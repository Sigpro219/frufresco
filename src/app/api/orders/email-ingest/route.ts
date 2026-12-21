import { NextResponse, after } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { isSpreadsheetFile, resolveSpreadsheetMimeType, parseSpreadsheetWorkbook } from '@/lib/spreadsheets';

const getSupabaseAdmin = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Missing Supabase environment variables: NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(url, key);
};

import { fetchGeminiExtraction, findBestProductMatchDetails, recordLearningMemory, extractPurchaseOrderFromText } from '@/lib/orders/order-parser-engine';
import { isPlaceholderName, isPlaceholderProfile, normalizeNameTokensForMatch } from '@/lib/orders/profilePlaceholderGuard';
import { inferExtensionFromMime } from '@/lib/orders/hostingerImapSync';
import { normalizeAliasKey, normalizeAliasesMap } from '@/lib/orders/productAliasUtils';
import { hasExplicitLibraWord, isKgUnitName } from '@/lib/orders/unitConversionEngine';
import { buildBogotaCalendarContext, hasExplicitNumericDate, resolveExplicitRelativeDeliveryDate, stripQuotedEmailHistory } from '@/lib/orders/bogotaDateParser';
import { getBogotaDateString } from '@/lib/dateUtils';
import { formatBogotaDate } from '@/lib/dateUtils';
import {
  extractDraftSummary,
  filterCandidateDraftsForClient,
  evaluateDraftWithDeepSeekReconciler,
  resolveIngestChannel,
  resolvePrimaryRecipientEmail,
  mergeSeenChannels,
  appendChannelToDraftRecord,
} from '@/lib/orders/dualAgentReconciler';

async function fetchGemini(apiKey: string, prompt: string, base64Image?: string, mimeType?: string): Promise<string> {
  try {
    const res = await fetchGeminiExtraction(apiKey, prompt, base64Image, mimeType || 'application/pdf');
    return typeof res === 'string' ? res : JSON.stringify(res);
  } catch (err: any) {
    console.error('[Gemini Inbound Ingest] Error con motor unificado:', err.message);
    throw err;
  }
}

export function safeExtractJson(rawText: string): any {
  if (!rawText) return null;
  let clean = rawText.trim();
  const match = clean.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (match && match[1]) {
    try {
      return JSON.parse(match[1].trim());
    } catch (e) {
      // Fallback
    }
  }
  const firstBrace = clean.indexOf('{');
  const lastBrace = clean.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(clean.slice(firstBrace, lastBrace + 1).trim());
    } catch (e) {
      // Fallback
    }
  }
  try {
    return JSON.parse(clean.replace(/^```json/i, '').replace(/^```/i, '').replace(/```$/i, '').trim());
  } catch (e) {
    return null;
  }
}

export const maxDuration = 60; // Increase Vercel timeout to 60s for Gemini
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';



export async function POST(req: Request) {
  const supabaseAdmin = getSupabaseAdmin();
  
    // 1. Webhook Security
    const { searchParams } = new URL(req.url);
    const secret = searchParams.get('secret');
    if (process.env.WEBHOOK_SECRET && secret !== process.env.WEBHOOK_SECRET) {
      console.error('[Email Inbound] Unauthorized access attempt.');
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let rawPayloadStr = '';
    try {
      rawPayloadStr = await req.text();
      const payload = JSON.parse(rawPayloadStr);
      const incomingChannel = resolveIngestChannel(payload);

      const headers = payload.headers || {};
      const envelope = payload.envelope || {};
      const rawSubject = headers.subject || headers.Subject || '';
      const rawFrom = headers.from || headers.From || envelope.from || '';
      const messageId = headers['message-id'] || headers['Message-ID'] || envelope.id || null;
      const plainText = payload.plain || '';

      // 1. Extract clean subject and identifiers
      const cleanSubject = rawSubject
        .replace(/^\[RAW_WEBHOOK\]\s*/i, '')
        .replace(/^\[EML-[A-Z0-9]+\]\s*/i, '')
        .replace(/^\[Adjunto\s+\d+\/\d+\]\s*/i, '')
        .replace(/^\[Pedido\s+\d+\/\d+\]\s*/i, '')
        .replace(/^(?:RV|RE|VS|Fwd|FW):\s*/gi, '')
        .trim();

      // Clean sender email
      let senderEmail = rawFrom;
      const matchEmail = rawFrom.match(/<([^>]+)>/);
      if (matchEmail) {
        senderEmail = matchEmail[1];
      }
      senderEmail = senderEmail.trim().toLowerCase();

      // Check forwarded sender
      const deMatch = plainText.match(/(?:De|From):\s*([^<\r\n]+)?\s*<?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})>?/i);
      let forwardedOriginalEmail: string | null = null;
      if (deMatch && deMatch[2]) {
        forwardedOriginalEmail = deMatch[2].trim().toLowerCase();
      }

      const corporateEmails = ['frufrescodigital@gmail.com', 'adminfrufrescodigital@gmail.com', 'pedidos@frufresco.com', 'pedidos@frufresco.co', 'copia.pedidos@frufresco.co', 'e.copia@frufresco.com', 'admin@frufresco.com', 'investcortes@gmail.com', 'contacto@investmentscortes.com'];
      if ((corporateEmails.includes(senderEmail) || senderEmail.endsWith('@frufresco.com') || senderEmail.endsWith('@frufresco.co')) && forwardedOriginalEmail && !corporateEmails.includes(forwardedOriginalEmail)) {
        senderEmail = forwardedOriginalEmail;
      }

      // Check for OC / Purchase order number in subject
      const ocMatch = cleanSubject.match(/\b(?:OC|OCC|SC|PEDIDO|ORDEN|SOLPED)?[#\s_-]*([0-9]{5,12})\b/i);
      const ocNumber = ocMatch ? ocMatch[1] : null;

      // 2. IMMEDIATE DEDUPLICATION CHECK (Anti-rebote de 15 minutos previo a inserción / Gemini)
      // Debe prevenir únicamente REINTENTOS DUPLICADOS IDÉNTICOS (mismo message-id, mismo archivo/OC),
      // PERO NUNCA descartar correos distintos del mismo cliente que traen adjuntos u órdenes diferentes con asunto genérico ("Envio documentos", "Pedido", etc.).
      const incomingAtts = (payload.attachments || []).map((att: any) => ({
        name: (att.filename || att.file_name || '').toLowerCase().trim(),
        size: att.content ? att.content.length : (att.size || 0)
      })).filter((a: any) => a.name);

      const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { data: recentDrafts } = await supabaseAdmin
        .from('order_drafts')
        .select('id, email_subject, email_body, source_email, created_at, extracted_items')
        .gte('created_at', fifteenMinutesAgo);

      if (recentDrafts && recentDrafts.length > 0) {
        const matched15mDrafts = recentDrafts.filter((d: any) => {
          const dSubject = d.email_subject || '';
          const dSource = (d.source_email || '').toLowerCase();
          const sameSender = dSource === senderEmail ||
                             dSource === rawFrom.toLowerCase() ||
                             (forwardedOriginalEmail && dSource === forwardedOriginalEmail);

          // Si el remitente NO coincide en absoluto, no es un duplicado de este remitente
          if (!sameSender) return false;

          // 1. Verificación por Message-ID idéntico (reintentos exactos del webhook o servidor de correo)
          const dDebugPayload = d.extracted_items?.debug_payload;
          const dHeaders = dDebugPayload?.headers || {};
          const dEnvelope = dDebugPayload?.envelope || {};
          const dMsgId = dHeaders['message-id'] || dHeaders['Message-ID'] || dEnvelope?.id || null;
          if (messageId && dMsgId && messageId === dMsgId) {
            console.log(`[Email Inbound] Deduplicación: Message-ID idéntico (${messageId}) detectado.`);
            return true;
          }

          // 2 & 3. Verificación inteligente por archivos adjuntos (nombre + tamaño en bytes) y cuerpo de texto (Anti-Cortocircuito de Deltas)
          let dAtts: Array<{ name: string; size: number }> = [];
          if (dDebugPayload?.attachments && Array.isArray(dDebugPayload.attachments)) {
            dAtts = dDebugPayload.attachments.map((a: any) => ({
              name: (a.filename || a.file_name || '').toLowerCase().trim(),
              size: a.content ? a.content.length : (a.size || 0)
            })).filter((a: any) => a.name);
          } else if (Array.isArray(d.extracted_items)) {
            const meta = d.extracted_items.find((x: any) => x && x.isMetadata);
            if (meta?.attachments && Array.isArray(meta.attachments)) {
              dAtts = meta.attachments.map((a: any) => ({
                name: (a.name || a.filename || '').toLowerCase().trim(),
                size: a.size || 0
              })).filter((a: any) => a.name);
            } else if (meta?.attachmentName) {
              dAtts = [{ name: meta.attachmentName.toLowerCase().trim(), size: 0 }];
            }
          }
          const dAttNames = dAtts.map((a) => a.name);
          const prevBody300 = (d.email_body || dDebugPayload?.plain || '').replace(/\s+/g, ' ').trim().slice(0, 300);
          const currBody300 = (plainText || '').replace(/\s+/g, ' ').trim().slice(0, 300);
          const sameBody300 = prevBody300 === currBody300;

          // Si AMBOS correos tienen adjuntos:
          if (incomingAtts.length > 0 && dAtts.length > 0) {
            const hasSameAttachmentsAndSizes =
              incomingAtts.length === dAtts.length &&
              incomingAtts.every((att: any) =>
                dAtts.some((da) => da.name === att.name && (da.size === 0 || att.size === 0 || da.size === att.size))
              );
            if (hasSameAttachmentsAndSizes && sameBody300) {
              console.log(`[Email Inbound] Deduplicación: Adjuntos y cuerpo idénticos (${dAttNames.join(', ')}) detectados para ${senderEmail}.`);
              return true;
            }
            return false;
          }

          // Si uno tiene adjuntos y el otro no, no son duplicados
          if ((incomingAtts.length > 0 && dAttNames.length === 0) || (incomingAtts.length === 0 && dAttNames.length > 0)) {
            return false;
          }

          // 4. Si NINGUNO tiene adjuntos (correo de texto plano puro sin documento)
          if (incomingAtts.length === 0 && dAttNames.length === 0) {
            const prevSub = dSubject
              .replace(/^\[EML-[A-Z0-9]+\]\s*/i, '')
              .replace(/^\[RAW_WEBHOOK\]\s*/i, '')
              .replace(/^\[Adjunto\s+\d+\/\d+\]\s*/i, '')
              .replace(/^\[Pedido\s+\d+\/\d+\]\s*/i, '')
              .replace(/^(?:RV|RE|VS|Fwd|FW):\s*/gi, '')
              .trim()
              .toLowerCase();
            const currSub = cleanSubject.toLowerCase();

            // Solo si tanto el asunto como el texto inicial del mensaje son idénticos
            if (prevSub === currSub && cleanSubject.length > 3) {
              const prevBody = (d.email_body || dDebugPayload?.plain || '').replace(/\s+/g, ' ').trim().slice(0, 150);
              const currBody = (plainText || '').replace(/\s+/g, ' ').trim().slice(0, 150);
              if (prevBody && currBody && prevBody === currBody) {
                console.log(`[Email Inbound] Deduplicación: Correo de texto idéntico repetido de ${senderEmail}.`);
                return true;
              }
            }
          }

          return false;
        });

        if (matched15mDrafts.length > 0) {
          for (const md of matched15mDrafts) {
            await appendChannelToDraftRecord(
              supabaseAdmin,
              md,
              incomingChannel,
              'SYNTACTIC_DUPLICATE_ABSORBED',
              senderEmail
            );
          }
          console.log(`[Email Inbound] Deduplicación inmediata (15m): Se detectó correo duplicado reciente (OC: ${ocNumber || 'N/A'}, Asunto: "${cleanSubject}", Canal: ${incomingChannel}). Canal fusionado en ${matched15mDrafts.length} borrador(es).`);
          return NextResponse.json({ success: true, message: 'Duplicate email ignored', channelMerged: incomingChannel }, { status: 200 });
        }
      }

      // Save email immediately to the 'order_drafts' table to ensure we have a record
      // Using extracted_items JSONB column to store the raw payload for debugging + channel seal
      const { data: mailRecord, error: mailErr } = await supabaseAdmin
        .from('order_drafts')
        .insert([{
          email_subject: '[RAW_WEBHOOK] ' + (payload.headers?.subject || payload.headers?.Subject || 'Sin Asunto'),
          source_email: payload.headers?.from || payload.headers?.From || payload.envelope?.from || 'desconocido',
          status: 'pending',
          extracted_items: {
            debug_payload: payload,
            ingestChannel: incomingChannel,
            seenInChannels: [incomingChannel],
          }
        }])
        .select()
        .single();

      if (mailErr) {
        console.error('[Email Inbound] Error saving raw mail payload to drafts:', mailErr);
      }

      // 2. KICK OFF ASYNCHRONOUS PROCESSING
      // We process the email parsing, Gemini extraction, attachments and drafts in the background.
      // This immediately returns 200 OK to CloudMailin to prevent Vercel Function Invocation timeouts.
      const processMailAsync = async () => {
        const mailId = mailRecord?.id;
        const draftUuid = mailRecord?.id || crypto.randomUUID();
        let fromField = '';
        let subject = '';
        console.log(`[Email Inbound] Asynchronously processing mail record: ${mailId}`);

        try {
          const headers = payload.headers || {};
          const envelope = payload.envelope || {};

          fromField = headers.from || headers.From || envelope.from || '';
          const toField = headers.to || headers.To || envelope.to || '';
          subject = headers.subject || headers.Subject || '';
          const plainText = payload.plain || '';
          const htmlText = payload.html || '';
          const rawAttachments = Array.isArray(payload.attachments) ? payload.attachments : [];
          let resolvedHtmlText = htmlText;

          // Helper para escapar caracteres especiales en regex
          const escapeRegex = (s: string) => s.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');

          // Mapa de recursos subidos previamente para evitar subidas duplicadas
          const preUploadedAssetMap = new Map<string, string>();
          const preUploadedByIndex = new Map<number, string>();

          // Pre-procesar todos los adjuntos para subir imágenes inline y resolver referencias cid: en htmlText
          if (rawAttachments.length > 0 && resolvedHtmlText) {
            try {
              try {
                await supabaseAdmin.storage.createBucket('order-attachments', { public: true });
              } catch (_) {}

              for (let attIdx = 0; attIdx < rawAttachments.length; attIdx++) {
                const att = rawAttachments[attIdx];
                if (!att || !att.content) continue;
                (att as any)._rawIndex = attIdx;

                const attFileName = att.file_name || att.filename || `inline_${attIdx}${inferExtensionFromMime(att.content_type || 'image/png')}`;
                let mimeType = att.content_type || 'image/png';
                const lowerName = attFileName.toLowerCase();
                if (!att.content_type || att.content_type === 'application/octet-stream') {
                  if (lowerName.endsWith('.pdf')) mimeType = 'application/pdf';
                  else if (lowerName.endsWith('.png')) mimeType = 'image/png';
                  else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) mimeType = 'image/jpeg';
                  else if (lowerName.endsWith('.webp')) mimeType = 'image/webp';
                  else if (lowerName.endsWith('.gif')) mimeType = 'image/gif';
                }

                const rawCid = (att.content_id || att.cid || (att.headers && (att.headers['content-id'] || att.headers['Content-ID'])) || '').trim();
                const cleanCid = rawCid.replace(/^<|>$/g, '').trim();
                const isInline = !!cleanCid || (att.disposition && att.disposition.toLowerCase() === 'inline');
                const isImage = mimeType.startsWith('image/') || lowerName.endsWith('.png') || lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg') || lowerName.endsWith('.webp') || lowerName.endsWith('.gif');

                if (isImage || isInline) {
                  let publicUrl = '';
                  try {
                    const buffer = Buffer.from(att.content, 'base64');
                    const sanitizedName = attFileName.replace(/[^a-zA-Z0-9.-]/g, '_');
                    const storagePath = `${draftUuid}_inline_${attIdx}_${sanitizedName}`;
                    const { error: upErr } = await supabaseAdmin.storage
                      .from('order-attachments')
                      .upload(storagePath, buffer, { contentType: mimeType, upsert: true });

                    if (!upErr) {
                      const { data: { publicUrl: pUrl } } = supabaseAdmin.storage
                        .from('order-attachments')
                        .getPublicUrl(storagePath);
                      publicUrl = pUrl;
                    }
                  } catch (upErr) {
                    console.warn(`[Email Inbound] Error subiendo imagen inline ${attFileName} a storage:`, upErr);
                  }

                  const finalImgSrc = publicUrl || `data:${mimeType};base64,${att.content}`;
                  preUploadedByIndex.set(attIdx, finalImgSrc);

                  if (cleanCid) {
                    preUploadedAssetMap.set(cleanCid, finalImgSrc);
                    const escCid = escapeRegex(cleanCid);
                    resolvedHtmlText = resolvedHtmlText.replace(
                      new RegExp(`(src=["']?)cid:[^"'>\\s]*${escCid}[^"'>\\s]*(["']?)`, 'gi'),
                      `$1${finalImgSrc}$2`
                    );
                  }

                  if (attFileName) {
                    preUploadedAssetMap.set(lowerName, finalImgSrc);
                    const escName = escapeRegex(attFileName);
                    resolvedHtmlText = resolvedHtmlText.replace(
                      new RegExp(`(src=["']?)cid:[^"'>\\s]*${escName}[^"'>\\s]*(["']?)`, 'gi'),
                      `$1${finalImgSrc}$2`
                    );
                  }
                }
              }

              // Fallback para CIDs huérfanos en HTML (ej. correos de Outlook con CIDs como UUIDs y adjuntos genéricos image.png)
              const remainingCids = resolvedHtmlText.match(/src=["']?cid:[^"'>\s]+["']?/gi);
              if (remainingCids && remainingCids.length > 0) {
                let rIdx = 0;
                resolvedHtmlText = resolvedHtmlText.replace(/src=["']?cid:[^"'>\s]+["']?/gi, (match) => {
                  while (rIdx < rawAttachments.length) {
                    const src = preUploadedByIndex.get(rIdx);
                    rIdx++;
                    if (src) return `src="${src}"`;
                  }
                  return match;
                });
              }
            } catch (inlineErr) {
              console.warn('[Email Inbound] Error al pre-procesar imágenes inline:', inlineErr);
            }
          }

          // Check if there are documents (.pdf, .xlsx, .xls, .ods, .csv, etc.)
          const hasDocuments = rawAttachments.some((att: any) => {
            const name = (att.file_name || att.filename || '').toLowerCase();
            const mime = (att.content_type || '').toLowerCase();
            return name.endsWith('.pdf') || mime.includes('pdf') || isSpreadsheetFile(name, mime);
          });

          // Filter attachments for order processing:
          let attachments = rawAttachments.filter((att: any) => {
            if (!att.content) return false;
            const lowerName = (att.file_name || att.filename || '').toLowerCase();
            const mimeType = (att.content_type || '').toLowerCase();
            const isImage = mimeType.startsWith('image/') || lowerName.endsWith('.png') || lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg') || lowerName.endsWith('.webp') || lowerName.endsWith('.gif');
            
            // If the email ALREADY has PDF or Excel documents, ANY image is a signature logo / icon / banner!
            if (isImage && hasDocuments) {
              console.log(`[Email Inbound] Ignorando imagen de firma porque el correo contiene documento(s): ${lowerName}`);
              return false;
            }
            
            const sizeInKB = att.content.length / 1.33 / 1024;
            const isLogoOrSignature = lowerName.includes('logo') || lowerName.includes('firma') || lowerName.includes('banner') ||
                                      lowerName.includes('icon') || lowerName.includes('social') || lowerName.includes('facebook') ||
                                      lowerName.includes('instagram') || lowerName.includes('whatsapp') || lowerName.includes('twitter');

            if (isImage) {
              // Si no hay documentos PDF/Excel, las imágenes sustanciales (>= 15KB) que no sean logos son órdenes/pedidos (ej. OxoHotel)
              if (sizeInKB < 15 || isLogoOrSignature) {
                console.log(`[Email Inbound] Ignorando adjunto de imagen pequeño/firma: ${lowerName} (${Math.round(sizeInKB)}KB)`);
                return false;
              }
            }
            return true;
          });
          
          // Clean subject from technical prefixes like [RAW_WEBHOOK], RV:, RE:, VS:, Fwd:, FW:
          const cleanSubject = subject
            .replace(/^\[RAW_WEBHOOK\]\s*/i, '')
            .replace(/^(?:RV|RE|VS|Fwd|FW):\s*/gi, '')
            .trim();

          // Clean forwarded message headers if present to prevent client profile matching issues and product parsing noise
          let cleanedBodyText = plainText;
          let forwardedOriginalEmail: string | null = null;
          let forwardedOriginalName: string | null = null;

          // Detect Spanish & English forward headers
          const forwardBlockRegex = /[-]+\s*(?:Mensaje reenviado|Forwarded message)\s*[-]+\s*\r?\n(?:(?:De|From|Date|Fecha|Subject|Asunto|To|Para|Cc):\s*[^\r\n]*\r?\n)*/gi;
          
          // Extract original sender from forwarded header block before stripping it
          const deMatch = plainText.match(/(?:De|From):\s*([^<\r\n]+)?\s*<?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})>?/i);
          if (deMatch) {
            if (deMatch[1] && deMatch[1].trim()) {
              forwardedOriginalName = deMatch[1].trim();
            }
            if (deMatch[2] && deMatch[2].trim()) {
              forwardedOriginalEmail = deMatch[2].trim().toLowerCase();
            }
          }

          cleanedBodyText = cleanedBodyText.replace(forwardBlockRegex, '').trim();
          
          // DEBUG: Append attachment info to plainText so we can see it in Supabase
          let debugInfo = '\n\n[DEBUG] Attachments info: ' + JSON.stringify(attachments.map((a: any) => ({name: a.filename, type: a.content_type, size: a.content ? a.content.length : 0})));
          let currentPlainText = plainText + debugInfo;

          // Extract clean email address (e.g. "John Doe <john@example.com>" -> "john@example.com")
          let senderEmail = fromField;
          const matchEmail = fromField.match(/<([^>]+)>/);
          if (matchEmail) {
            senderEmail = matchEmail[1];
          }
          senderEmail = senderEmail.trim().toLowerCase();

          const corporateEmails = ['frufrescodigital@gmail.com', 'adminfrufrescodigital@gmail.com', 'pedidos@frufresco.com', 'pedidos@frufresco.co', 'copia.pedidos@frufresco.co', 'e.copia@frufresco.com', 'admin@frufresco.com', 'investcortes@gmail.com', 'contacto@investmentscortes.com'];
          let isCorporateSender = corporateEmails.includes(senderEmail) || senderEmail.endsWith('@frufresco.com') || senderEmail.endsWith('@frufresco.co') || senderEmail.includes('vercel') || senderEmail.includes('supabase');

          // If sender is corporate/internal (or forwarded email), override senderEmail with extracted original email if available
          if (isCorporateSender && forwardedOriginalEmail && !corporateEmails.includes(forwardedOriginalEmail)) {
            console.log(`[Email Inbound] Correo reenviado detectado. Reemplazando remitente corporativo (${senderEmail}) con cliente original: ${forwardedOriginalEmail}`);
            senderEmail = forwardedOriginalEmail;
            isCorporateSender = false;
          }

          // 1. IGNORAR de inmediato si es un correo automático o notificación de sistema
          const isAutoReply = 
            headers['auto-submitted'] || 
            headers['Auto-Submitted'] || 
            subject.toLowerCase().startsWith('¡hemos recibido tu pedido!') ||
            subject.toLowerCase().startsWith('hemos recibido tu pedido') ||
            subject.toLowerCase().includes('auto-reply') || 
            subject.toLowerCase().includes('autoreply') || 
            subject.toLowerCase().includes('delivery status notification') || 
            subject.toLowerCase().includes('undelivered mail') || 
            subject.toLowerCase().includes('failure notice') ||
            senderEmail.includes('mailer-daemon') ||
            senderEmail.includes('noreply') ||
            senderEmail.includes('no-reply') ||
            senderEmail.includes('github') ||
            senderEmail.includes('vercel') ||
            senderEmail.includes('supabase') ||
            senderEmail.includes('googleplay') ||
            senderEmail.includes('googleone') ||
            senderEmail.includes('resend.com');

          if (isAutoReply) {
            console.log(`[Email Inbound] Ignorando correo automático/spam. Emisor: ${senderEmail}, Asunto: ${subject}`);
            if (mailId) {
              await supabaseAdmin.from('order_drafts').delete().eq('id', mailId);
            }
            return;
          }

          // 2. DEDUPLICACIÓN INTELIGENTE (Anti-rebote de 5 minutos)
          // Si ya existe un borrador reciente para este mismo remitente y mismo archivo/OC, ignorar.
          // Pero si trae adjuntos diferentes (ej. múltiples pedidos de Monserrate), NO borrar.
          const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
          const cleanSubjectForDedupe = (cleanSubject || subject || '').trim();

          const { data: existingRecentDrafts } = await supabaseAdmin
            .from('order_drafts')
            .select('id, email_subject, email_body, created_at, extracted_items')
            .eq('source_email', senderEmail)
            .gte('created_at', fiveMinutesAgo)
            .neq('id', mailId || '');

          if (existingRecentDrafts && existingRecentDrafts.length > 0) {
            const currentAttNames = attachments.map((a: any) => (a.filename || a.file_name || '').toLowerCase().trim()).filter(Boolean);

            const currentAttsWithSize = attachments.map((a: any) => ({
              name: (a.filename || a.file_name || '').toLowerCase().trim(),
              size: a.content ? a.content.length : (a.size || 0)
            })).filter((a: any) => a.name);

            const matched5mDrafts = existingRecentDrafts.filter((d: any) => {
              // Comprobar adjuntos (nombre + tamaño en bytes) y cuerpo limpio (300 chars)
              let dAtts: Array<{ name: string; size: number }> = [];
              if (d.extracted_items?.debug_payload?.attachments && Array.isArray(d.extracted_items.debug_payload.attachments)) {
                dAtts = d.extracted_items.debug_payload.attachments.map((a: any) => ({
                  name: (a.filename || a.file_name || '').toLowerCase().trim(),
                  size: a.content ? a.content.length : (a.size || 0)
                })).filter((a: any) => a.name);
              } else if (Array.isArray(d.extracted_items)) {
                const meta = d.extracted_items.find((x: any) => x && x.isMetadata);
                if (meta?.attachments && Array.isArray(meta.attachments)) {
                  dAtts = meta.attachments.map((a: any) => ({
                    name: (a.name || a.filename || '').toLowerCase().trim(),
                    size: a.size || 0
                  })).filter((a: any) => a.name);
                } else if (meta?.attachmentName) {
                  dAtts = [{ name: meta.attachmentName.toLowerCase().trim(), size: 0 }];
                }
              }
              const dAttNames = dAtts.map((a) => a.name);
              const prevBody300 = (d.email_body || d.extracted_items?.debug_payload?.plain || '').replace(/\s+/g, ' ').trim().slice(0, 300);
              const currBody300 = (plainText || '').replace(/\s+/g, ' ').trim().slice(0, 300);
              const sameBody300 = prevBody300 === currBody300;

              // Si ambos tienen adjuntos:
              if (currentAttNames.length > 0 && dAtts.length > 0) {
                const sameAtts =
                  currentAttsWithSize.length === dAtts.length &&
                  currentAttsWithSize.every((att: any) =>
                    dAtts.some((da) => da.name === att.name && (da.size === 0 || att.size === 0 || da.size === att.size))
                  );
                return sameAtts && sameBody300;
              }

              // Si uno tiene y otro no, no es duplicado
              if (currentAttNames.length > 0 || dAttNames.length > 0) {
                return false;
              }

              // 3. Si ninguno tiene adjuntos (texto plano puro), comparar asunto normalizado y cuerpo
              const prevSub = (d.email_subject || '')
                .replace(/^\[EML-[A-Z0-9]+\]\s*/i, '')
                .replace(/^\[RAW_WEBHOOK\]\s*/i, '')
                .replace(/^\[Adjunto\s+\d+\/\d+\]\s*/i, '')
                .replace(/^\[Pedido\s+\d+\/\d+\]\s*/i, '')
                .replace(/^(?:RV|RE|VS|Fwd|FW):\s*/gi, '')
                .trim();
              const currSub = cleanSubjectForDedupe
                .replace(/^(?:RV|RE|VS|Fwd|FW):\s*/gi, '')
                .trim();

              if (prevSub.toLowerCase() === currSub.toLowerCase() && cleanSubjectForDedupe.length > 3) {
                const prevBody = (d.email_body || d.extracted_items?.debug_payload?.plain || '').replace(/\s+/g, ' ').trim().slice(0, 150);
                const currBody = (plainText || '').replace(/\s+/g, ' ').trim().slice(0, 150);
                return prevBody && currBody && prevBody === currBody;
              }

              return false;
            });

            if (matched5mDrafts.length > 0) {
              for (const md of matched5mDrafts) {
                await appendChannelToDraftRecord(
                  supabaseAdmin,
                  md,
                  incomingChannel,
                  'SYNTACTIC_DUPLICATE_ABSORBED',
                  senderEmail
                );
              }
              console.log(`[Email Inbound] Deduplicación (5m): Se detectó correo duplicado reciente de ${senderEmail} con asunto "${cleanSubjectForDedupe}" (Canal: ${incomingChannel}). Canal fusionado y abortando duplicado.`);
              if (mailId) {
                await supabaseAdmin.from('order_drafts').delete().eq('id', mailId);
              }
              return;
            }
          }

          // --- INICIO ENRUTAMIENTO DINÁMICO ---
          let inboxOrders = 'pedidos@frufresco.com';
          let inboxCommercial = 'contacto@investmentscortes.com';
          try {
            const { data: dbSettings } = await supabaseAdmin
              .from('app_settings')
              .select('key, value')
              .in('key', ['inbox_email_orders', 'inbox_email_commercial']);

            if (dbSettings) {
              const ordersSetting = dbSettings.find((s: any) => s.key === 'inbox_email_orders');
              const commSetting = dbSettings.find((s: any) => s.key === 'inbox_email_commercial');
              if (ordersSetting) inboxOrders = ordersSetting.value;
              if (commSetting) inboxCommercial = commSetting.value;
            }
          } catch (err: any) {
            console.error('[Email Inbound] Error querying app_settings for routing:', err.message);
          }

          // Determine if the email was sent to our corporate email address (inspecting To, Cc, Delivered-To, X-Original-To)
          let recipientEmail = resolvePrimaryRecipientEmail(headers, envelope, inboxOrders);
          if (!recipientEmail) {
            recipientEmail = toField;
            const matchTo = toField.match(/<([^>]+)>/);
            if (matchTo) {
              recipientEmail = matchTo[1];
            }
            recipientEmail = recipientEmail.trim().toLowerCase();
          }

          const cleanInboxOrders = inboxOrders.toLowerCase().trim();
          const cleanInboxCommercial = inboxCommercial.toLowerCase().trim();

          // Check if matches Commercial Inbox address (investcortes@gmail.com)
          const isCommercialRecipient = recipientEmail === cleanInboxCommercial || recipientEmail === 'investcortes@gmail.com' || recipientEmail === 'adminfrufrescodigital@gmail.com' || recipientEmail === 'gestion.comercial@frufresco.com' || recipientEmail === 'facturacion.electronica@frufresco.com' || cleanInboxCommercial.includes(recipientEmail);
          if (isCommercialRecipient) {
            console.log(`[Email Inbound] Route: COMMERCIAL inbox (${recipientEmail}). Processing attachments and saving to mail table.`);
            
            // Upload attachments if present
            const commercialUploadedAttachments: any[] = [];
            for (let i = 0; i < attachments.length; i++) {
              const att = attachments[i];
              try {
                const attFileName = att.file_name || att.filename || `adjunto_${i}${inferExtensionFromMime(att.content_type)}`;
                const base64Data = att.content;
                let mimeType = att.content_type || 'application/octet-stream';
                const lowerName = attFileName.toLowerCase();
                
                if (!att.content_type || att.content_type === 'application/octet-stream') {
                  if (lowerName.endsWith('.pdf')) mimeType = 'application/pdf';
                  else if (lowerName.endsWith('.png')) mimeType = 'image/png';
                  else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) mimeType = 'image/jpeg';
                  else if (isSpreadsheetFile(lowerName)) mimeType = resolveSpreadsheetMimeType(lowerName);
                }

                try {
                  await supabaseAdmin.storage.createBucket('order-attachments', { public: true });
                } catch (_) {}

                const buffer = Buffer.from(base64Data, 'base64');
                const sanitizedFilename = attFileName.replace(/[^a-zA-Z0-9.-]/g, '_');
                const storagePath = `commercial_${Date.now()}_${i}_${sanitizedFilename}`;
                const { error: uploadError } = await supabaseAdmin.storage
                  .from('order-attachments')
                  .upload(storagePath, buffer, { contentType: mimeType, upsert: true });

                if (!uploadError) {
                  const { data: { publicUrl } } = supabaseAdmin.storage
                    .from('order-attachments')
                    .getPublicUrl(storagePath);
                  commercialUploadedAttachments.push({
                    name: attFileName,
                    filename: attFileName,
                    url: publicUrl,
                    content_type: mimeType,
                    size: buffer.length
                  });
                }
              } catch (attErr) {
                console.error('[Email Inbound] Error saving commercial attachment:', attErr);
              }
            }

            // Insert cleanly into mail table
            await supabaseAdmin
              .from('mail')
              .insert([{
                to_email: recipientEmail,
                subject: cleanSubject || subject || '(Sin Asunto)',
                status: 'pending',
                is_inbound: true,
                inbox_type: 'commercial',
                message: {
                  text: cleanedBodyText,
                  html: htmlText,
                  sender_email: senderEmail,
                  sender_name: forwardedOriginalName || fromField,
                  attachments: commercialUploadedAttachments,
                  received_at: new Date().toISOString()
                }
              }]);

            // Clean up temporary order_drafts record
            if (mailId) {
              await supabaseAdmin.from('order_drafts').delete().eq('id', mailId);
            }
            return;
          }

          // Check if matches Orders Inbox address
          const isOrdersRecipient = recipientEmail === cleanInboxOrders || recipientEmail === 'frufrescodigital@gmail.com' || recipientEmail === 'pedidos@frufresco.com' || recipientEmail === 'pedidos@frufresco.co' || recipientEmail === 'copia.pedidos@frufresco.co' || recipientEmail === 'e.copia@frufresco.com';
          if (isOrdersRecipient) {
            console.log(`[Email Inbound] Route: ORDERS inbox (${recipientEmail}). Running AI extraction.`);
            if (mailId) {
              await supabaseAdmin
                .from('mail')
                .update({ 
                  is_inbound: true,
                  inbox_type: 'orders',
                  to_email: recipientEmail,
                  sender_email: senderEmail
                })
                .eq('id', mailId);
            }
          }
          // --- FIN ENRUTAMIENTO DINÁMICO ---

          const isCorporateRecipient = corporateEmails.includes(recipientEmail) || recipientEmail.endsWith('@frufresco.com') || recipientEmail.endsWith('@frufresco.co');

          if (isCorporateSender && toField && !forwardedOriginalEmail && attachments.length === 0) {
            // Si el emisor es corporativo (frufrescodigital@gmail.com) sin adjuntos ni reenvío, se trata de un correo saliente
            
            // Si el destinatario también es corporativo, se aborta para evitar bucles.
            if (isCorporateRecipient) {
              console.log(`[Email Inbound] Ignorando correo corporativo interno de loop sin adjuntos. De: ${senderEmail} Para: ${recipientEmail}`);
              if (mailId) {
                await supabaseAdmin.from('order_drafts').delete().eq('id', mailId);
              }
              return;
            }

            console.log(`[Email Inbound] Correo saliente detectado (CCO/BCC) desde emisor corporativo (${senderEmail}). Asociando al destinatario (cliente): ${recipientEmail}`);
            senderEmail = recipientEmail; // Usar el destinatario para buscar la ficha del cliente y responderle
          } else {
            // Si el emisor NO es corporativo (ej: cliente externo) o es un correo con adjuntos/reenviado
            console.log(`[Email Inbound] Correo entrante procesable recibido de: ${senderEmail} hacia corporativo: ${recipientEmail} con asunto: ${subject} (Adjuntos: ${attachments.length})`);
          }

    // 1. Declare client profile reference and pre-fetch active products for SKU matching
    let profile: any = null;
    let globalDbProducts: any[] = [];
    try {
      const pageSize = 1000;
      let page = 0;
      let hasMore = true;
      while (hasMore) {
        const from = page * pageSize;
        const to = from + pageSize - 1;
        const { data: dbProducts, error: prodErr } = await supabaseAdmin
          .from('products')
          .select('id, name, accounting_id, sku, unit_of_measure, weight_kg')
          .eq('is_active', true)
          .range(from, to);
        if (prodErr) throw prodErr;
        if (dbProducts && dbProducts.length > 0) {
          globalDbProducts.push(...dbProducts);
          hasMore = dbProducts.length === pageSize;
          page++;
        } else {
          hasMore = false;
        }
      }
    } catch (e) {
      console.error('[Email Ingest] Error pre-fetching active products:', e);
    }

    const activeProductById = new Map((globalDbProducts || []).map((p: any) => [p.id, p]));
    let activeAliases: Record<string, string> = {};
    try {
      const { data: aliasSetting } = await supabaseAdmin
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
      console.warn('[Email Ingest] Error pre-fetching ai_product_aliases:', aliasErr);
    }

    let attachmentUrl: string | null = null;
    let attachmentName: string | null = null;

    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'Gemini API Key is missing' }, { status: 500 });
    }

    let extractedData: any = {
      clientInDocument: '',
      documentType: 'Email',
      items: []
    };

    // 2. Parse email body or attachments with Gemini
    let uploadedAttachments: { name: string, url: string }[] = [];
    let parsedAttachments: any[] = [];

    if (attachments.length > 0) {
      // Define standard generic extraction prompt template
      const genericPrompt = `
        Eres un asistente de logística experto en digitalización de pedidos para FruFresco.
        FECHA ACTUAL DEL SISTEMA: ${buildBogotaCalendarContext()}
        
        ASUNTO DEL CORREO: "${subject}"
        
        CONTEXTO ADICIONAL (Texto del cuerpo del correo enviado por el cliente):
        """
        ${cleanedBodyText}
        """
        
        TAREA:
        1. Analiza el documento adjunto (puede ser una imagen de WhatsApp, foto de pedido, PDF) para extraer la lista de productos solicitados.
           - REGLA CRÍTICA DE EXTRACCIÓN DE PRODUCTOS EN ADJUNTOS:
             * Extrae productos ÚNICAMENTE si están visualmente escritos, tabulados, fotografiados o impresos DENTRO del documento o imagen adjunta.
             * Si la imagen o archivo adjunto es un logotipo, firma, banner, publicidad, membrete o gráfico institucional SIN una tabla o lista física de alimentos/productos, el arreglo "items" para este archivo DEBE ser estrictamente un arreglo VACÍO ([]).
             * NUNCA copies o extraigas productos del texto del correo dentro de este adjunto si dicho adjunto no los contiene visualmente. El texto del cuerpo del correo solo debe usarse en este adjunto como contexto para extraer metadatos del cliente (Razón Social, Sede, Dirección, Teléfono, NIT, Horario de Entrega y Orden de Compra).
        2. Identifica el nombre o empresa del CLIENTE, dirección de entrega física, número de teléfono, cédula/NIT y jornada preferida de entrega combinando el análisis del documento adjunto y del cuerpo del correo electrónico anterior.
           - GUÍA DE FIRMA/PIE DE PÁGINA: La firma o pie de página del correo suele contener el NOMBRE DE LA EMPRESA, la DIRECCIÓN y el NÚMERO DE TELÉFONO de contacto. Busca en esa zona específica (generalmente al final del correo, después de expresiones como "Atentamente" o "Cordialmente") para identificar y extraer estos datos con precisión.
           - NOMBRE DEL CLIENTE: Identifica el nombre comercial de la empresa, marca o contacto en la firma/pie de página. NUNCA uses nombres de ciudades/países (como "Bogotá-Colombia", "Bogotá", "Colombia") como el nombre del cliente; busca el nombre real del negocio o contacto.
           - DIRECCIÓN DE ENTREGA: Extrae la dirección física escrita en el correo o firma (ej. "Carrera 7 #45-78"). Limpia cualquier texto extra de despedida o firma, guardando únicamente la nomenclatura de la dirección. Si no hay dirección explícita, devuelve null o vacío.
        3. Identifica la franja u horario de entrega. Si en el correo o documento se indica un horario o franja horaria de entrega, debes asumir la jornada correspondiente:
           - Si el horario está en el rango de la mañana (ej. "7:00 a 11:00 am", "7:30 a 11:50 am", "mañana", "7:00am a 12:00pm"), asume "AM".
           - Si el horario está en el rango de la tarde (ej. "1:00 pm a 5:00 pm", "tarde", "12:00pm a 6:00pm"), asume "PM".
           - Si el horario cubre tanto mañana como tarde (ej. "7:00 am a 4:00 pm", "todo el día", "cualquier hora"), asume "Cualquier hora".
           - Si se listan horarios por sede (ej. "Bosques de Athan: 7am a 4pm", "Clínica Roma: 7:30am a 11:50am"), intenta deducir cuál aplica basándote en el nombre o dirección del cliente. Si no se puede deducir o es el horario general (ej. "horario de recibo es de 7:00 a 11:00"), asume la jornada del horario general o la que corresponda (ej. "7:00 a 11:00 de la mañana" -> "AM").
           - Si no hay información de horario, pon null.
           - El campo "deliverySlot" debe ser estrictamente uno de los siguientes valores: "AM", "PM", "Cualquier hora", o null.
        4. Clasifica el tipo de cliente en "clientType". Usa "b2b_client" si es una empresa, negocio, restaurante, hotel, cafetería (HORECA), distribuidora, o tiene NIT comercial. Usa "b2c_client" si es un cliente individual/hogar (persona natural que compra para su casa).
        5. Extrae la fecha de entrega general solicitada en "deliveryDate" en formato "YYYY-MM-DD". Revisa muy atentamente tanto el ASUNTO DEL CORREO como el cuerpo/documento para encontrar indicaciones de fecha de ENTREGA o DESPACHO (ej. "Pedido para mañana", "Despacho 25/06/2026", "Entrega viernes", etc.). REGLA CRÍTICA: NUNCA uses la "Fecha de Orden", "Fecha de Elaboración", "Fecha de Emisión" o fecha de impresión del documento como "deliveryDate". Si no se especifica explícitamente una fecha de entrega/despacho distinta, pon null.
        6. Identifica el NÚMERO DE ORDEN DE COMPRA (OC / OCC / PO / SOLPED / Pedido N° / O/C / Referencia de Pedido):
           - Busca en recuadros destacados de cabecera o esquinas con títulos como "Orden de Compra", "O/C", "PO Number", "No. Pedido", "No. Orden", "OCC", "Pedido" (ej. "OC00066351", "OCC 66351", "PO-9812", "SOLPED-4521").
           - Revisa también el ASUNTO DEL CORREO (ej. "FW: OCC 66351 EUROFARMA") o texto del cuerpo.
           - Extrae el código limpio en el campo "purchaseOrder". Si no existe ninguna orden de compra, pon null.
        7. Extrae todos los productos solicitados y su cantidad numérica.
             - Identifica dinámicamente qué columna contiene la "CANTIDAD PEDIDA" o "CANTIDAD TOTAL". No asumas que siempre es la tercera columna.
             - Si la cabecera (título) de la columna de cantidades está vacía o es nula en el documento/tabla, pero claramente contiene los valores totales numéricos del pedido, asume que esa es la columna correcta y extrae las cantidades de ahí.
             - Evita extraer Códigos de Barras o códigos PLU como si fueran cantidades.
             - Si la tabla incluye una columna de CANTIDAD TOTAL y luego columnas adicionales que desglosan esa cantidad por sedes, usa ÚNICAMENTE la CANTIDAD TOTAL. Ignora los desgloses para no duplicar las cantidades.
             - Asegúrate de extraer la cantidad pedida correcta que aparece junto al nombre del producto.
             - CRÍTICO - FECHAS POR ÍTEM: Si el documento tiene:
                  (a) Una columna de fecha de entrega individual (ej. "F. Entrega", "Fecha Entrega", "Fecha", "Fecha de despacho"),
                  (b) Secciones o grupos de productos separados por encabezados que contienen fechas distintas (ej. una sección "Entrega 23/07/2026" seguida de productos, y otra sección "Entrega 25/07/2026" con más productos),
                  (c) O cualquier indicación de que cada producto tiene su propia fecha de entrega diferente a la global;
                ENTONCES debes OBLIGATORIAMENTE asignar la fecha específica de entrega de cada producto en el campo "deliveryDate" de ese ítem en formato "YYYY-MM-DD". PROPAGA la fecha de la sección/encabezado más cercano a cada ítem si no hay columna explícita.
                Si un ítem NO tiene fecha de entrega específica diferente a la general, coloca null en su "deliveryDate".
             - IMPORTANTE: IGNORA todos los productos cuya CANTIDAD PEDIDA sea 0 o esté vacía. EXTRAE ÚNICAMENTE productos con cantidad mayor a 0.
             - Extrae también la unidad de medida (ej. "Kg", "Lb", "Litro", etc.). Si el producto no tiene descripción de unidades en el texto del pedido (ej. "12 huevos", "1 lechuga crespa"), debes establecer obligatoriamente la unidad como "Unidad".
        8. Extrae las observaciones, notas o especificaciones de calidad del producto en el campo "observations".
           - REGLA CRÍTICA DE OBSERVACIONES: Las observaciones deben venir ÚNICAMENTE de anotaciones explícitas de calidad (por ejemplo: 'maduro', 'pintón', 'delgados').
           - NUNCA asumas que los textos que acompañan al nombre en la columna del producto (como "INSTITUCIONAL", "1000G", "KILO", "PAQ 1000 G") son observaciones o características. Esos textos pertenecen al nombre del producto, NO a observaciones. Si no hay una observación explícita y separada del producto, pon null.
        
        REGLAS CRÍTICAS:
        - Devuelve ÚNICAMENTE un objeto JSON puro. Sin texto extra, sin bloques de código.
        - Las cantidades deben ser estrictamente numéricas (si dice "una libra", pon 1. Si no hay cantidad, asume 1).
        - MUY IMPORTANTE: El campo "items" DEBE ser SIEMPRE un arreglo (Array) de objetos. Incluso si está vacío, o si el usuario lista con guiones (-), extráelos como elementos del arreglo.

        REGLAS DE EXCLUSIÓN CRÍTICA DE PRODUCTOS:
        * NUNCA extraigas el nombre del cliente, dirección, teléfono, NIT, número de factura o cualquier información de la cabecera/pie de página como si fuera un producto.
        * Si detectas un texto que coincide con el nombre de la empresa (ej. "CLUB BELLAVISTA", "ADR WORK", etc.) y un valor numérico extremadamente grande al lado (ej. "7900405437", "800234123", etc. que claramente es un teléfono, NIT o código de barra), es información del cliente/documento, NO es un producto del pedido. Queda TERMINANTEMENTE PROHIBIDO incluirlo en la lista de 'items'.
        * Cualquier cantidad que sea mayor a 5000 (o que parezca un código numérico largo como un teléfono o NIT) debe ser ignorada como producto y NO debe incluirse en la lista de 'items'.
        
        FORMATO DE RESPUESTA ESPERADO:
        {
          "clientInDocument": "Nombre o Empresa Detectada",
          "purchaseOrder": "Número de Orden de Compra o null",
          "documentType": "Imagen/WhatsApp/PDF",
          "address": "Dirección física limpia extraída o vacio",
          "phone": "Teléfono extraído o vacio",
          "nit": "NIT o cédula extraída o vacio",
          "deliverySlot": "AM / PM / Cualquier hora / null",
          "deliveryDate": "YYYY-MM-DD o null",
          "clientType": "b2b_client o b2c_client",
          "items": [
            { 
              "originalName": "Nombre del Producto", 
              "quantity": 10, 
              "unit": "Kg / Lb / Unidad / Litro / null", 
              "observations": "Cualquier nota u observación específica del producto o null",
              "deliveryDate": "YYYY-MM-DD o null"
            }
          ]
        }
      `;

      // Process ALL attachments in parallel (Storage upload + AI Parse)
      const attachmentPromises = attachments.map(async (attachment, i) => {
        const attFileName = attachment.file_name || attachment.filename || `adjunto_${i}${inferExtensionFromMime(attachment.content_type)}`;
        const base64Data = attachment.content;
        let mimeType = attachment.content_type || 'application/octet-stream';
        const lowerName = attFileName.toLowerCase();
        
        if (!attachment.content_type || attachment.content_type === 'application/octet-stream') {
          if (lowerName.endsWith('.pdf')) mimeType = 'application/pdf';
          else if (lowerName.endsWith('.png')) mimeType = 'image/png';
          else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) mimeType = 'image/jpeg';
          else if (lowerName.endsWith('.webp')) mimeType = 'image/webp';
          else if (isSpreadsheetFile(lowerName)) mimeType = resolveSpreadsheetMimeType(lowerName);
        }

        const lowerMime = mimeType.toLowerCase();
        const attIsExcel = isSpreadsheetFile(lowerName, lowerMime);

        // A. Upload to Supabase Storage in parallel (o reutilizar si ya fue subido en el pre-procesamiento inline)
        const cleanContentId = (attachment.content_id || attachment.cid || (attachment.headers && (attachment.headers['content-id'] || attachment.headers['Content-ID'])) || '').replace(/^<|>$/g, '').trim();
        const rawIdx = (attachment as any)._rawIndex ?? i;
        let publicUrl = (cleanContentId ? preUploadedAssetMap.get(cleanContentId) : '') || preUploadedByIndex.get(rawIdx) || preUploadedAssetMap.get(lowerName) || '';
        if (!publicUrl || publicUrl.startsWith('data:')) {
          try {
            try {
              await supabaseAdmin.storage.createBucket('order-attachments', { public: true });
            } catch (_) {}

            const buffer = Buffer.from(base64Data, 'base64');
            const sanitizedFilename = attFileName.replace(/[^a-zA-Z0-9.-]/g, '_');
            const storagePath = `${draftUuid}_${i}_${sanitizedFilename}`;
            const { error: uploadError } = await supabaseAdmin.storage
              .from('order-attachments')
              .upload(storagePath, buffer, {
                contentType: mimeType,
                upsert: true
              });

            if (!uploadError) {
              const { data: { publicUrl: pUrl } } = supabaseAdmin.storage
                .from('order-attachments')
                .getPublicUrl(storagePath);
              publicUrl = pUrl;
              console.log(`[Email Inbound] Parallel attachment ${i} (${attFileName}) uploaded to Supabase: ${publicUrl}`);
            } else {
              console.error(`[Email Inbound] Failed parallel upload for attachment ${i}:`, uploadError);
            }
          } catch (uploadErr) {
            console.error(`[Email Inbound] Parallel storage upload handler crashed for attachment ${i}:`, uploadErr);
          }
        }

        // B. Parse attachment text content if Excel, or call Gemini
        let attProgrammaticExcelItems: any[] = [];
        let attExcelTextContext = '';

        if (attIsExcel) {
          try {
            const buffer = Buffer.from(base64Data, 'base64');
            const workbook = XLSX.read(buffer, { type: 'buffer' });
            let csvContent = '';
            for (const sheetName of workbook.SheetNames) {
              csvContent += `\n--- HOJA: ${sheetName} ---\n`;
              csvContent += XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName]);
            }
            attExcelTextContext = csvContent;

            const { extractedItems: progItems } = parseSpreadsheetWorkbook(workbook, XLSX);
            attProgrammaticExcelItems = (progItems || []).map(p => ({
              originalName: p.originalName,
              quantity: p.quantity,
              unit: p.unit || '',
              observations: p.observations || ''
            }));

            console.log(`[Email Inbound] Excel attachment ${attFileName} converted to CSV (${csvContent.length} chars) and extracted ${attProgrammaticExcelItems.length} programmatic items.`);
          } catch (err) {
            console.error('[Email Inbound] Error reading Excel buffer:', err);
          }
        }

        let attExtractedData: any = { items: [] };

        if (!attIsExcel) {
          try {
            let text = await fetchGemini(apiKey, genericPrompt, base64Data, mimeType);
            attExtractedData = safeExtractJson(text) || { items: [] };
            if (attExtractedData.items && !Array.isArray(attExtractedData.items)) {
              if (typeof attExtractedData.items === 'object') {
                attExtractedData.items = Object.keys(attExtractedData.items).map(key => ({ originalName: key, quantity: attExtractedData.items[key] }));
              } else {
                attExtractedData.items = [];
              }
            }
          } catch (e) {
            console.error('Failed to parse Gemini output for attachment:', e);
          }
        } else {
          const excelPrompt = `
          Eres un asistente de logística experto en digitalización de pedidos para FruFresco.
          FECHA ACTUAL DEL SISTEMA: ${buildBogotaCalendarContext()}
          ASUNTO DEL CORREO: "${subject}"
          CONTEXTO ADICIONAL (Texto del cuerpo del correo enviado por el cliente):
          """
          ${cleanedBodyText}
          """
          CONTENIDO DEL ARCHIVO ADJUNTO EXCEL/CSV:
          ${attExcelTextContext}

          TAREA:
          1. Identifica el nombre o empresa del CLIENTE matriz, dirección de entrega física, número de teléfono, cédula/NIT y jornada preferida de entrega.
          2. Identifica el NÚMERO DE ORDEN DE COMPRA (OC / OCC / PO / SOLPED / Pedido N° / O/C / Referencia) en el Excel o asunto del correo y guárdalo en "purchaseOrder" o null.
          3. Extrae la lista completa de productos del Excel/CSV en la propiedad 'items':
             - "originalName": Nombre comercial del alimento en español limpio (ej. "AGUACATE", "AJO", "APIO", "BANANO CRIOLLO", "CEBOLLA CABEZONA BLANCA", "CILANTRO"). NUNCA uses columnas de códigos PLU, ID, CÓDIGO o números como el nombre del producto; extrae SIEMPRE la descripción o nombre del producto en español.
             - "quantity": Cantidad numérica solicitada mayor a cero. Si hay columnas para una sede o destino específico (ej. "JARDIN RICAURTE"), toma la cantidad indicada para ese destino.
             - REGLA CRÍTICA DE CANTIDAD: IGNORA todos los productos cuya CANTIDAD PEDIDA sea 0 o esté vacía. EXTRAE ÚNICAMENTE productos con cantidad mayor a cero (> 0).
             - "unit": Unidad de medida o presentación exacta ("KG", "UND", "UNIDAD", "KILO", "BOLSA", etc.).
             - "observations": Código PLU, especificación de calidad o corte si existe.
          4. Identifica la franja u horario de entrega: "AM", "PM", "Cualquier hora", o null.
          5. Clasifica el tipo de cliente en "clientType": "b2b_client" o "b2c_client".
          6. Extrae la fecha de entrega solicitada en "deliveryDate" en formato "YYYY-MM-DD" o null.
          FORMATO DE RESPUESTA ESPERADO:
          {
            "clientInDocument": "Nombre o Empresa Detectada",
            "purchaseOrder": "Número de Orden de Compra o null",
            "documentType": "Email con Excel adjunto",
            "address": "Dirección física limpia extraída o vacio",
            "phone": "Teléfono extraído o vacio",
            "nit": "NIT o cédula extraída o vacio",
            "deliverySlot": "AM / PM / Cualquier hora / null",
            "deliveryDate": "YYYY-MM-DD o null",
            "clientType": "b2b_client o b2c_client",
            "items": [
              { "originalName": "AGUACATE", "quantity": 4, "unit": "KILO", "observations": "PLU 33", "deliveryDate": "YYYY-MM-DD o null" }
            ]
          }
          `;
          try {
            let text = await fetchGemini(apiKey, excelPrompt);
            attExtractedData = safeExtractJson(text) || { items: [] };
            const filterExcelItems = (items: any[], clientName: string) => {
              if (!items || items.length === 0) return [];
              const cleanClient = clientName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
              return items.filter((itm: any) => {
                const numQty = parseFloat(String(itm.quantity || '').replace(',', '.'));
                // Poka-Yoke Escenario 433 SDD: descartar rigurosamente cantidades <= 0, vacías, nulas o NaN
                if (isNaN(numQty) || numQty <= 0) return false;
                if (numQty > 50000) return false;
                const cleanProd = String(itm.originalName || itm.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
                if (!cleanProd || cleanProd.length < 2) return false;
                // Filtrar solo si el nombre del producto es EXACTAMENTE idéntico al nombre del cliente
                if (cleanClient && cleanClient.length > 5 && cleanProd === cleanClient) {
                  return false;
                }
                return true;
              });
            };

            // SOBERANÍA DEL MOTOR TABULAR DETERMINISTA (Escenario 433 SDD):
            // Si el parser tabular matemático extrajo ítems con cantidad válida (> 0), esa es la fuente canónica e inmutable.
            if (attProgrammaticExcelItems.length > 0) {
              console.log(`[Email Inbound] Soberanía Tabular activa: usando ${attProgrammaticExcelItems.length} ítems deterministas de parseSpreadsheetWorkbook para ${attFileName}.`);
              attExtractedData.items = filterExcelItems(attProgrammaticExcelItems, attExtractedData.clientInDocument || '');
            } else if (Array.isArray(attExtractedData.items) && attExtractedData.items.length > 0) {
              attExtractedData.items = filterExcelItems(attExtractedData.items, attExtractedData.clientInDocument || '');
            } else if (attExtractedData.items && !Array.isArray(attExtractedData.items)) {
              if (typeof attExtractedData.items === 'object') {
                const objItems = Object.keys(attExtractedData.items).map(key => ({ originalName: key, quantity: attExtractedData.items[key] }));
                attExtractedData.items = filterExcelItems(objItems, attExtractedData.clientInDocument || '');
              } else {
                attExtractedData.items = [];
              }
            } else {
              attExtractedData.items = [];
            }
          } catch (e) {
            console.error('Failed to parse Gemini output for Excel content:', e);
            if (attProgrammaticExcelItems.length > 0) {
              const filterExcelItems = (items: any[], clientName: string) => {
                if (!items || items.length === 0) return [];
                const cleanClient = clientName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
                return items.filter((itm: any) => {
                  const numQty = parseFloat(String(itm.quantity || '').replace(',', '.'));
                  if (isNaN(numQty) || numQty <= 0) return false;
                  if (numQty > 50000) return false;
                  const cleanProd = String(itm.originalName || itm.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
                  if (!cleanProd || cleanProd.length < 2) return false;
                  if (cleanClient && cleanClient.length > 5 && cleanProd === cleanClient) return false;
                  return true;
                });
              };
              attExtractedData.items = filterExcelItems(attProgrammaticExcelItems, attExtractedData.clientInDocument || '');
              attExtractedData.documentType = 'Email con Excel adjunto';
            }
          }
        }

        const detectedPoInAtt = attExtractedData.purchaseOrder || attExtractedData.poNumber || extractPurchaseOrderFromText(subject) || extractPurchaseOrderFromText(cleanedBodyText) || null;

        return {
          name: attFileName,
          url: publicUrl,
          content_type: mimeType,
          content_id: cleanContentId || null,
          is_inline: !!cleanContentId || (attachment.disposition && attachment.disposition.toLowerCase() === 'inline'),
          processed: false,
          orderId: null,
          purchaseOrder: detectedPoInAtt,
          deliveryDate: attExtractedData.deliveryDate || null,
          deliverySlot: attExtractedData.deliverySlot || null,
          clientInDocument: attExtractedData.clientInDocument || null,
          documentType: attExtractedData.documentType || (attIsExcel ? 'Email con Excel adjunto' : 'Imagen/WhatsApp/PDF'),
          address: attExtractedData.address || null,
          phone: attExtractedData.phone || null,
          nit: attExtractedData.nit || null,
          clientType: attExtractedData.clientType || null,
          items: attExtractedData.items || []
        };
      });

      parsedAttachments = await Promise.all(attachmentPromises);
      uploadedAttachments = parsedAttachments.map(att => ({ name: att.name, url: att.url }));

      // DIAGNOSTIC LOG: Show per-attachment AI extraction results for deliveryDate per item
      parsedAttachments.forEach((att, i) => {
        const uniqueDates = [...new Set((att.items || []).map((itm: any) => itm.deliveryDate || null))];
        console.log(`[Email Inbound] [DIAG] Adjunto ${i+1}/${parsedAttachments.length}: "${att.name}" | globalDate=${att.deliveryDate} | po=${att.purchaseOrder} | itemDates=[${uniqueDates.join(', ')}] | items=${(att.items || []).length}`);
      });

      if (uploadedAttachments.length > 0) {
        attachmentUrl = uploadedAttachments[0].url;
        attachmentName = uploadedAttachments[0].name;
      }

      if (parsedAttachments.length > 0) {
        extractedData = {
          clientInDocument: parsedAttachments[0].clientInDocument,
          purchaseOrder: parsedAttachments[0].purchaseOrder || extractPurchaseOrderFromText(subject) || extractPurchaseOrderFromText(cleanedBodyText) || null,
          documentType: parsedAttachments[0].documentType,
          address: parsedAttachments[0].address,
          phone: parsedAttachments[0].phone,
          nit: parsedAttachments[0].nit,
          deliverySlot: parsedAttachments[0].deliverySlot,
          deliveryDate: parsedAttachments[0].deliveryDate,
          clientType: parsedAttachments[0].clientType,
          items: parsedAttachments[0].items || []
        };
      }
    }
    
    // Si no hay adjuntos, o los adjuntos eran solo firmas/logos que no contenían productos, procesar el cuerpo del correo
    const hasValidAttachmentItems = Array.isArray(extractedData.items) && extractedData.items.length > 0;
    if (attachments.length === 0 || !hasValidAttachmentItems) {
      console.log('[Email Inbound] Processing plain text email body (no attachments or attachments had 0 items)');
      // Parse the email text body directly
      const prompt = `
        Eres un asistente de logística para FruFresco.
        FECHA ACTUAL DEL SISTEMA: ${buildBogotaCalendarContext()}
        
        ASUNTO DEL CORREO: "${subject}"
        
        CUERPO DEL CORREO ELECTRÓNICO ENVIADO POR EL CLIENTE:
        """
        ${cleanedBodyText}
        """

        Analiza tanto el asunto como el cuerpo de este correo electrónico que contiene una solicitud de pedido.
        TAREA:
        1. Identifica el nombre o empresa del CLIENTE que firma o envía el correo.
           - GUÍA DE FIRMA/PIE DE PÁGINA: La firma o pie de página del correo suele contener el NOMBRE DE LA EMPRESA, la DIRECCIÓN y el NÚMERO DE TELÉFONO de contacto. Busca en esa zona específica (generalmente al final del correo, después de expresiones como "Atentamente" o "Cordialmente") para identificar y extraer estos datos con precisión.
           - NOMBRE DEL CLIENTE: Identifica el nombre comercial de la empresa, marca o contacto en la firma/pie de página. NUNCA uses nombres de ciudades/países (como "Bogotá-Colombia", "Bogotá", "Colombia") como el nombre del cliente; busca el nombre real del negocio o contacto.
        2. Extrae todos los productos solicitados con sus cantidades.
           - Si el texto es un arreglo/JSON o tabla, la tercera columna (índice 2) contiene la CANTIDAD TOTAL del pedido. Ignora por completo las columnas posteriores (las que vienen después de la tercera columna), ya que son desgloses por sede y sumarlas causaría una duplicación.
           - NO confundas el código PLU (primera columna) con la cantidad. 
           - IMPORTANTE: IGNORA todos los productos cuya CANTIDAD PEDIDA sea 0 o esté vacía. EXTRAE ÚNICAMENTE productos con cantidad mayor a 0.
           - Extrae también la unidad de medida (ej. "Kg", "Lb", "Litro", etc.). Si el producto no tiene descripción de unidades en el texto del pedido (ej. "12 huevos", "1 lechuga crespa"), debes establecer obligatoriamente la unidad como "Unidad".
        3. Extrae la dirección de entrega de forma limpia.
           - DIRECCIÓN DE ENTREGA: Extrae únicamente la dirección física escrita en el correo o firma (ej. "Carrera 7 #45-78", "Carrera 15 # 134A 25, Apartamento 802, Barrio Cedritos, Bogotá"). Limpia cualquier texto extra de comentarios, solicitudes, despedida o firma. Quédate estrictamente con la nomenclatura geográfica de la dirección. NUNCA incluyas frases del cuerpo del correo como "Por favor confirmar disponibilidad...", "Adjunto pedido...", etc. Si no hay dirección explícita, devuelve null o vacío.
        3. Clasifica el tipo de cliente en "clientType". Usa "b2b_client" si es una empresa, negocio, restaurante, hotel, cafetería (HORECA), distribuidora, o tiene NIT comercial (suele empezar con 8 o 9). Usa "b2c_client" si es un cliente individual/hogar.
        4. Identifica la franja u horario de entrega. Si en el correo se indica un horario o franja horaria de entrega, debes asumir la jornada correspondiente:
           - Si el horario está en el rango de la mañana (ej. "7:00 a 11:00 am", "7:30 a 11:50 am", "mañana", "7:00am a 12:00pm"), asume "AM".
           - Si el horario está en el rango de la tarde (ej. "1:00 pm a 5:00 pm", "tarde", "12:00pm a 6:00pm"), asume "PM".
           - Si el horario cubre tanto mañana como tarde (ej. "7:00 am a 4:00 pm", "todo el día", "cualquier hora"), asume "Cualquier hora".
           - Si se listan horarios por sede (ej. "Bosques de Athan: 7am a 4pm", "Clínica Roma: 7:30am a 11:50am"), intenta deducir cuál aplica basándote en el nombre o dirección del cliente. Si no se puede deducir o es el horario general (ej. "horario de recibo es de 7:00 a 11:00"), asume la jornada del horario general o la que corresponda (ej. "7:00 a 11:00 de la mañana" -> "AM").
        5. Extrae la fecha de entrega general solicitada en "deliveryDate" en formato "YYYY-MM-DD". Revisa muy atentamente tanto el ASUNTO DEL CORREO como el cuerpo para encontrar indicaciones de fecha de ENTREGA o DESPACHO (ej. "Pedido para mañana", "Despacho 25/06/2026", "Entrega viernes", etc.). REGLA CRÍTICA: NUNCA uses la fecha de emisión/elaboración del documento como "deliveryDate". Usa la fecha actual del sistema como referencia (ej. si hoy es 24 de junio y dice "mañana", la fecha de entrega es 2026-06-25; si dice "para el viernes" y hoy es miércoles, calcula la fecha del próximo viernes). Si no se especifica ninguna fecha de entrega en el asunto ni en el cuerpo, pon null.
        6. Extrae todos los productos solicitados y su cantidad numérica.
           - Si el texto es un arreglo/JSON o tabla, la tercera columna (índice 2) contiene la CANTIDAD TOTAL del pedido. Ignora por completo las columnas posteriores (las que vienen después de la tercera columna), ya que son desgloses por sede y sumarlas causaría una duplicación.
           - NO confundas el código PLU (primera columna) con la cantidad.
           - IMPORTANTE: Si se especifica explícitamente una fecha de entrega en la misma línea o párrafo del producto (ej. "Hierbabuena para el 23/07"), extrae obligatoriamente esa fecha específica en el campo "deliveryDate" de ese ítem en formato "YYYY-MM-DD". Si el ítem no tiene una fecha de entrega específica por línea, coloca null.
           - IMPORTANTE: IGNORA todos los productos cuya CANTIDAD PEDIDA sea 0 o esté vacía. EXTRAE ÚNICAMENTE productos con cantidad mayor a 0.
           - Extrae también la unidad de medida (ej. "Kg", "Lb", "Litro", etc.). Si el producto no tiene descripción de unidades en el texto del pedido (ej. "12 huevos", "1 lechuga crespa"), debes establecer obligatoriamente la unidad como "Unidad".
        7. Extrae las observaciones, notas o especificaciones de calidad del producto en el campo "observations".
           - REGLA CRÍTICA DE OBSERVACIONES: Las observaciones deben venir ÚNICAMENTE de anotaciones explícitas de calidad (por ejemplo: 'maduro', 'pintón', 'delgados').
           - NUNCA asumas que los textos que acompañan al nombre en la columna del producto (como "INSTITUCIONAL", "1000G", "KILO", "PAQ 1000 G") son observaciones o características. Esos textos pertenecen al nombre del producto, NO a observaciones. Si no hay una observación explícita y separada del producto, pon null.
        
        REGLAS CRÍTICAS:
        - Devuelve ÚNICAMENTE un objeto JSON puro. Sin texto extra, sin bloques de código markdown.
        - Las cantidades deben ser numéricas.
        - MUY IMPORTANTE: El campo "items" DEBE ser SIEMPRE un arreglo (Array) de objetos.

        REGLAS DE EXCLUSIÓN CRÍTICA DE PRODUCTOS:
        * NUNCA extraigas el nombre del cliente, dirección, teléfono, NIT, número de factura o cualquier información de la cabecera/pie de página como si fuera un producto.
        * Si detectas un texto que coincide con el nombre de la empresa (ej. "CLUB BELLAVISTA", "ADR WORK", etc.) y un valor numérico extremadamente grande al lado (ej. "7900405437", "800234123", etc. que claramente es un teléfono, NIT o código de barra), es información del cliente/documento, NO es un producto del pedido. Queda TERMINANTEMENTE PROHIBIDO incluirlo en la lista de 'items'.
        * Cualquier cantidad que sea mayor a 5000 (o que parezca un código numérico largo como un teléfono o NIT) debe ser ignorada como producto y NO debe incluirse en la lista de 'items'.
        
        FORMATO DE RESPUESTA ESPERADO:
        {
          "clientInDocument": "Nombre o Empresa Detectada",
          "purchaseOrder": "Número de Orden de Compra o null",
          "documentType": "Email",
          "address": "Dirección física limpia extraída o vacio",
          "deliverySlot": "AM / PM / Cualquier hora / null",
          "deliveryDate": "YYYY-MM-DD o null",
          "phone": "Teléfono extraído o vacio",
          "nit": "NIT o cédula extraída o vacio",
          "clientType": "b2b_client o b2c_client",
          "items": [
            { "originalName": "Tomate Chonto", "quantity": 15, "unit": "Kg / Lb / Unidad / Litro / null", "observations": "Cualquier nota u observación específica del producto o null", "deliveryDate": "YYYY-MM-DD o null" }
          ]
        }
      `;

      try {
        let text = await fetchGemini(apiKey, prompt);
        console.log('[Email Inbound] Raw Gemini plain text:', text);
        
        extractedData = safeExtractJson(text) || { items: [] };
        if (extractedData.items && !Array.isArray(extractedData.items)) {
          if (typeof extractedData.items === 'object') {
            extractedData.items = Object.keys(extractedData.items).map(key => ({ originalName: key, quantity: extractedData.items[key] }));
          } else {
            extractedData.items = [];
          }
        }
      } catch (e) {
        console.error('Failed to parse Gemini output for email text:', e);
      }

      if (!extractedData.purchaseOrder) {
        extractedData.purchaseOrder = extractPurchaseOrderFromText(subject) || extractPurchaseOrderFromText(cleanedBodyText) || null;
      }
      
      // FALLBACK: If Gemini failed to extract items, try regex extraction
      if (!extractedData.items || !Array.isArray(extractedData.items) || extractedData.items.length === 0) {
        extractedData.items = [];
        const lines = cleanedBodyText.split('\n');
        const regex = /^[-*\s]*(\d+(?:[.,]\d+)?)\s*(kg|kls?|g|grs?|lb|lbs?|litros?|paquetes?|unidades?|unds?|cubetas?|manojos?|atados?|matas?|racimos?|canastillas?|cajas?)?\s*(de\s+)?(.+)/i;
        for (let line of lines) {
          line = line.trim();
          if (line === '-' || line === '') continue;
          if (line.toLowerCase().includes('dirección') || line.toLowerCase().includes('celular') || line.toLowerCase().includes('atentamente') || line.toLowerCase().includes('buenas') || line.toLowerCase().includes('favor')) continue;
          const match = line.match(regex);
          if (match) {
            extractedData.items.push({
              originalName: match[4].trim().replace(/^-+/, '').trim(),
              quantity: parseFloat(match[1].replace(',', '.')),
              unit: match[2] ? match[2] : 'Unidad'
            });
          }
        }
      }
      
      // FALLBACK: If Gemini failed to extract metadata, use regex
      const lines = cleanedBodyText.split('\n');
      let addressStr = '';
      let addressFound = false;
      for (let line of lines) {
        line = line.trim();
        // Extract Phone
        if (line.match(/celular|tel[ée]fono/i)) {
          const phoneMatch = line.match(/(\d[\d\s-]{6,}\d)/);
          if (phoneMatch && !extractedData.phone) extractedData.phone = phoneMatch[1].replace(/\D/g, '');
        }
        // Extract NIT/CC
        if (line.match(/c\.c\.|nit/i)) {
          const nitMatch = line.match(/(\d[\d\.-]{5,}\d)/);
          if (nitMatch && !extractedData.nit) extractedData.nit = nitMatch[1].replace(/\D/g, '');
        }
        // Extract Address
        if (addressFound && line !== '') {
          if (line.match(/celular|tel[ée]fono|c\.c\.|nit|atentamente|gracias|agradezco|quedo|favor|confirmar|disponibilidad|productos|valor|total|pedido|saludo/i)) {
            addressFound = false;
          } else if (addressStr.length < 120) {
            addressStr += (addressStr ? ', ' : '') + line;
          }
        }
        if (line.match(/direcci[óo]n/i)) {
          addressFound = true;
          const inLine = line.replace(/.*direcci[óo]n.*?:/i, '').replace(/\*/g, '').trim();
          if (inLine) addressStr = inLine;
        }
      }
      if (addressStr && !extractedData.address) extractedData.address = addressStr;

      // Fallback for client name extraction from signature lines above C.C./NIT/Celular
      const lowerClientName = String(extractedData.clientInDocument || '').toLowerCase().trim();
      const isBlacklistedName = !lowerClientName || 
        lowerClientName === 'desconocido' || 
        lowerClientName === 'no detectado' || 
        lowerClientName === 'none' || 
        lowerClientName === 'no especificado' || 
        lowerClientName === 'no especificada' ||
        lowerClientName.includes('bogota') ||
        lowerClientName.includes('colombia') ||
        lowerClientName.includes('atentamente') ||
        lowerClientName.includes('cordialmente');

      if (isBlacklistedName) {
        let nameCandidate = '';
        const signatureLines = cleanedBodyText.split('\n');
        for (let k = 0; k < signatureLines.length; k++) {
          const line = signatureLines[k].trim();
          if (line.match(/c\.c\.|nit|celular|tel[ée]fono/i)) {
            // Look up to 3 lines above to find the name
            for (let prevIdx = k - 1; prevIdx >= Math.max(0, k - 3); prevIdx--) {
              const prevLine = signatureLines[prevIdx].trim().replace(/\*/g, '');
              if (
                prevLine !== '' && 
                prevLine.length > 3 && 
                prevLine.length < 50 &&
                !prevLine.match(/direcci[óo]n|correo|email|pedido|tomate|papa|cebolla|zanahoria|gracias|atentamente|saludos|cordialmente|bogota|colombia/i) &&
                !prevLine.includes(':') &&
                !prevLine.includes('/') &&
                prevLine.match(/[a-zA-ZñÑáéíóúÁÉÍÓÚ]/)
              ) {
                nameCandidate = prevLine;
                break;
              }
            }
          }
          if (nameCandidate) break;
        }
        if (nameCandidate) {
          extractedData.clientInDocument = nameCandidate;
        }
      }
    }

    // 3. Identify Client in our database (we prioritize matching by NIT/CC if extracted from the email)
    let candidateProfiles: any[] = [];
    let cleanExtractedNit = '';
    
    if (extractedData.nit) {
      cleanExtractedNit = String(extractedData.nit).replace(/\D/g, '');
    }

    if (cleanExtractedNit) {
      console.log(`[Email Ingest] Extracted NIT: "${extractedData.nit}". Searching by NIT digits: "${cleanExtractedNit}"`);
      // Build possible NIT variants to query (e.g. 900.123.456-1, 9001234561, 900123456, 12.345.678)
      const nitQueries = [extractedData.nit, cleanExtractedNit];
      
      if (cleanExtractedNit.length === 10) {
        nitQueries.push(`${cleanExtractedNit.substring(0, 3)}.${cleanExtractedNit.substring(3, 6)}.${cleanExtractedNit.substring(6, 9)}-${cleanExtractedNit.substring(9)}`);
      }
      if (cleanExtractedNit.length === 9) {
        nitQueries.push(`${cleanExtractedNit.substring(0, 3)}.${cleanExtractedNit.substring(3, 6)}.${cleanExtractedNit.substring(6, 9)}`);
      }
      if (cleanExtractedNit.length === 8) {
        nitQueries.push(`${cleanExtractedNit.substring(0, 2)}.${cleanExtractedNit.substring(2, 5)}.${cleanExtractedNit.substring(5, 8)}`);
      }
      
      const uniqueNits = Array.from(new Set(nitQueries.filter(Boolean)));
      
      const { data: profilesByNit, error: nitError } = await supabaseAdmin
        .from('profiles')
        .select('id, company_name, contact_name, role, is_active, address, phone, nit')
        .in('role', ['b2b_client', 'b2c_client', 'client'])
        .in('nit', uniqueNits);

      if (nitError) {
        console.error('[Email Ingest] Error querying profiles by NIT:', nitError);
      } else if (profilesByNit && profilesByNit.length > 0) {
        console.log(`[Email Ingest] Found ${profilesByNit.length} profiles matching NIT.`);
        candidateProfiles = profilesByNit;
      } else {
        console.log('[Email Ingest] No profile found matching NIT in DB. Treating as a NEW client.');
      }
    }

    // Try searching by phone number (clean digits match) if no profile was matched by NIT
    let cleanExtractedPhone = '';
    if (extractedData.phone) {
      cleanExtractedPhone = String(extractedData.phone).replace(/\D/g, '');
    }

    if (candidateProfiles.length === 0 && cleanExtractedPhone && cleanExtractedPhone.length >= 7) {
      console.log(`[Email Ingest] Searching client by phone: ${cleanExtractedPhone}`);
      const { data: profilesByPhone, error: phoneError } = await supabaseAdmin
        .from('profiles')
        .select('id, company_name, contact_name, role, is_active, address, phone, nit')
        .in('role', ['b2b_client', 'b2c_client', 'client']);

      if (phoneError) {
        console.error('[Email Ingest] Error listing profiles for phone matching:', phoneError);
      } else if (profilesByPhone) {
        // Match if the db phone contains the extracted phone or vice-versa
        const matched = profilesByPhone.filter(p => {
          const dbPhoneClean = String(p.phone || '').replace(/\D/g, '');
          return dbPhoneClean && (dbPhoneClean.includes(cleanExtractedPhone) || cleanExtractedPhone.includes(dbPhoneClean));
        });
        if (matched.length > 0) {
          console.log(`[Email Ingest] Found ${matched.length} profiles matching phone number.`);
          candidateProfiles = matched;
        }
      }
    }

    // Only if we haven't found any profiles by NIT or Phone, search by sender email address across primary email and logistics_data
    if (candidateProfiles.length === 0 && senderEmail) {
      console.log(`[Email Ingest] Searching client by sender email (primary & logistics): ${senderEmail}`);
      
      // Query profiles by primary email or inside logistics_data JSONB
      const { data: profilesByEmail, error: emailError } = await supabaseAdmin
        .from('profiles')
        .select('id, company_name, contact_name, role, is_active, address, phone, nit, email, logistics_data')
        .in('role', ['b2b_client', 'b2c_client', 'client'])
        .or(`email.ilike.${senderEmail},logistics_data->>billing_email.ilike.${senderEmail},logistics_data->>contact_email.ilike.${senderEmail}`);

      if (emailError) {
        console.error('[Email Ingest] Error querying profiles by email:', emailError);
      } else if (profilesByEmail && profilesByEmail.length > 0) {
        const validEmailProfiles = profilesByEmail.filter((p) => !isPlaceholderProfile(p));
        if (validEmailProfiles.length > 0) {
          console.log(`[Email Ingest] Found ${validEmailProfiles.length} valid profile(s) matching sender email.`);
          candidateProfiles = validEmailProfiles;
        }
      }
    }

    const scoreProfileMatch = (detName: string, prof: any, detectedAddress?: string): number => {
      let score = 0;
      if (prof.is_active === false || isPlaceholderProfile(prof)) score -= 50000;

      const profName = (prof.company_name || prof.contact_name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      const normDet = (detName || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

      if (normDet && profName && !isPlaceholderName(detName) && !isPlaceholderName(prof.company_name || prof.contact_name)) {
        if (profName === normDet) score += 5000;
        else if (profName.includes(normDet) || normDet.includes(profName)) score += 3000;

        const wordsDet = normalizeNameTokensForMatch(detName);
        const wordsProf = normalizeNameTokensForMatch(prof.company_name || prof.contact_name || '');
        const commonWords = wordsDet.filter(w => wordsProf.includes(w));
        score += commonWords.length * 500;
      }

      // Reconciliación por dirección física si está disponible
      if (detectedAddress && prof.address) {
        const normDetAddr = detectedAddress.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\W+/g, " ").trim();
        const normProfAddr = prof.address.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\W+/g, " ").trim();
        const addrWordsDet = normDetAddr.split(/\s+/).filter(w => w.length > 2);
        const addrWordsProf = normProfAddr.split(/\s+/).filter(w => w.length > 2);
        const commonAddr = addrWordsDet.filter(w => addrWordsProf.includes(w));
        score += commonAddr.length * 300;
      }

      if (prof.role === 'b2b_client') score += 100;
      return score;
    };

    const namesMatch = (detName: string, profName: string): boolean => {
      if (isPlaceholderName(detName) || isPlaceholderName(profName)) return false;
      const words1 = normalizeNameTokensForMatch(detName);
      const words2 = normalizeNameTokensForMatch(profName);
      if (words1.length === 0 || words2.length === 0) return false;
      return words1.some((w) => words2.includes(w));
    };

    // If still no profile found, try a global fuzzy name match search against the whole database
    let detectedNameForFuzzy = extractedData.clientInDocument || '';
    if (typeof detectedNameForFuzzy !== 'string') {
      detectedNameForFuzzy = String(detectedNameForFuzzy);
    }
    detectedNameForFuzzy = detectedNameForFuzzy.trim();

    let hasNameMatch = false;
    if (candidateProfiles.length > 0 && detectedNameForFuzzy) {
      hasNameMatch = candidateProfiles.some(p => 
        namesMatch(detectedNameForFuzzy, p.contact_name || '') || namesMatch(detectedNameForFuzzy, p.company_name || '')
      );
    }

    if ((candidateProfiles.length === 0 || !hasNameMatch) && detectedNameForFuzzy && detectedNameForFuzzy.length > 3) {
      console.log(`[Email Ingest] Attempting global fuzzy name match for: "${detectedNameForFuzzy}"`);
      const { data: allProfiles, error: allProfilesError } = await supabaseAdmin
        .from('profiles')
        .select('id, company_name, contact_name, role, is_active, address, phone, nit')
        .in('role', ['b2b_client', 'b2c_client', 'client']);
      
      if (!allProfilesError && allProfiles) {
        // Excluir inactivos y evitar auto-match con el NIT propio de FruFresco/Investments Cortes (901393217) salvo remitente interno
        const isOwnVendorName = /investments\s*cortes|frufresco/i.test(detectedNameForFuzzy) && !/investments|cortes|frufresco/i.test(senderEmail || '');
        const matched = isOwnVendorName ? [] : allProfiles
          .filter(p => p.is_active !== false && !isPlaceholderProfile(p))
          .filter(p => String(p.nit || '').replace(/\D/g, '') !== '901393217')
          .filter(p => 
            namesMatch(detectedNameForFuzzy, p.contact_name || '') || namesMatch(detectedNameForFuzzy, p.company_name || '')
          );

        if (matched.length > 0) {
          console.log(`[Email Ingest] Found ${matched.length} profiles via global fuzzy name search.`);
          candidateProfiles = matched;
        }
      }
    }

    if (candidateProfiles && candidateProfiles.length > 0) {
      let detectedName = extractedData.clientInDocument || '';
      if (typeof detectedName !== 'string') {
        detectedName = String(detectedName);
      }

      // Ordenar candidatos por puntuación inteligente (activo + palabras en común + dirección)
      const sortedCandidates = [...candidateProfiles].sort((a, b) => {
        const scoreA = scoreProfileMatch(detectedName, a, extractedData.address);
        const scoreB = scoreProfileMatch(detectedName, b, extractedData.address);
        return scoreB - scoreA;
      });

      if (sortedCandidates.length > 0 && scoreProfileMatch(detectedName, sortedCandidates[0], extractedData.address) > -5000) {
        profile = sortedCandidates[0];
        console.log(`[Email Ingest] Selected best matching profile: "${profile.company_name}" (is_active: ${profile.is_active})`);
      } else if (candidateProfiles.length === 1) {
        profile = candidateProfiles[0];
      }
    }

    const addrVal = extractedData.address;
    const addressDetected = !!(addrVal && 
      addrVal.toLowerCase() !== 'no detectado' && 
      addrVal.toLowerCase() !== 'no detectada' && 
      addrVal.toLowerCase() !== 'null' && 
      addrVal.toLowerCase() !== 'vacio' && 
      addrVal.trim() !== '');

    if (profile) {
      if (!extractedData.address && profile.address) {
        extractedData.address = profile.address;
      }
      if (!extractedData.phone && profile.phone) {
        extractedData.phone = profile.phone;
      }
    }

    // 4. Determine client type (B2B vs B2C) based on rules & AI extraction
    let clientType = 'b2c_client';
    if (profile && (profile.role === 'b2b_client' || profile.role === 'b2c_client')) {
      clientType = profile.role;
    } else {
      const nitClean = extractedData.nit ? String(extractedData.nit).replace(/\D/g, '') : '';
      const clientNameLower = String(extractedData.clientInDocument || '').toLowerCase();
      const hasBusinessKeywords = [
        'sas', 's.a.', 's.a.s', 'ltda', 'comercializadora', 'distribuidora', 'inversiones', 
        'restaurante', 'cafe', 'cafeteria', 'hotel', 'hostel', 'grupo', 'cooperativa', 
        'fruver', 'supermercado', 'tienda', 'minimarket', 'negocio'
      ].some(keyword => {
        const regex = new RegExp(`\\b${keyword}\\b|${keyword}`, 'i');
        return regex.test(clientNameLower);
      });
      const startsWith8Or9 = nitClean.startsWith('8') || nitClean.startsWith('9');

      if (startsWith8Or9 || hasBusinessKeywords) {
        clientType = 'b2b_client';
      } else if (extractedData.clientType === 'b2b_client' || extractedData.clientType === 'b2c_client') {
        clientType = extractedData.clientType;
      }
    }

    // Normalize and/or assume delivery slot based on metadata or email content
    let finalDeliverySlot = extractedData.deliverySlot || null;
    if (finalDeliverySlot) {
      const lowerSlot = finalDeliverySlot.toString().toLowerCase().trim();
      if (lowerSlot.includes('am') || lowerSlot.includes('mañana') || lowerSlot.includes('morning') || lowerSlot.includes('mñn') || lowerSlot.includes('7:00') || lowerSlot.includes('7:30') || lowerSlot.includes('8:00') || lowerSlot.includes('11:00') || lowerSlot.includes('11:50')) {
        finalDeliverySlot = 'AM';
      } else if (lowerSlot.includes('pm') || lowerSlot.includes('tarde') || lowerSlot.includes('afternoon') || lowerSlot.includes('12:') || lowerSlot.includes('13:') || lowerSlot.includes('14:') || lowerSlot.includes('15:') || lowerSlot.includes('16:') || lowerSlot.includes('17:')) {
        finalDeliverySlot = 'PM';
      } else if (lowerSlot.includes('cualquier') || lowerSlot.includes('todo') || lowerSlot.includes('any') || lowerSlot.includes('all')) {
        finalDeliverySlot = 'Cualquier hora';
      } else {
        if (finalDeliverySlot !== 'AM' && finalDeliverySlot !== 'PM' && finalDeliverySlot !== 'Cualquier hora') {
          finalDeliverySlot = null;
        }
      }
    }
    
    if (!finalDeliverySlot && currentPlainText) {
      const bodyLower = currentPlainText.toLowerCase();
      const address = (extractedData.address || '').toLowerCase();
      const clientName = (extractedData.clientInDocument || '').toLowerCase();
      
      if (address.includes('athan') || clientName.includes('athan') || address.includes('bosques') || clientName.includes('bosques')) {
        finalDeliverySlot = 'Cualquier hora';
      } else if (address.includes('roma') || clientName.includes('roma') || address.includes('clínica') || clientName.includes('clínica')) {
        finalDeliverySlot = 'AM';
      } else {
        if (bodyLower.includes('7:00 a 11:00') || bodyLower.includes('7:00am a 11:00am') || bodyLower.includes('7:00 a.m. a 11:00 a.m.') || bodyLower.includes('7:00 a 11:00 de la mañana')) {
          finalDeliverySlot = 'AM';
        } else if (bodyLower.includes('7:00am a 04:00pm') || bodyLower.includes('7:00 am a 4:00 pm') || bodyLower.includes('7:00am a 4:00pm')) {
          finalDeliverySlot = 'Cualquier hora';
        } else if (bodyLower.includes('7:30am a 8:00am') || bodyLower.includes('11:00am a 11:50am')) {
          finalDeliverySlot = 'AM';
        } else if (bodyLower.includes('mañana') || bodyLower.includes('morning') || bodyLower.includes('am')) {
          finalDeliverySlot = 'AM';
        } else if (bodyLower.includes('tarde') || bodyLower.includes('pm')) {
          finalDeliverySlot = 'PM';
        }
      }
    }

    // Escenario 454 & 502 SDD: Sanitización Bogotá + parser determinístico de frases relativas
    const todayBogotaStr = getBogotaDateString();
    const cleanBodyForDate = stripQuotedEmailHistory(cleanedBodyText || currentPlainText || '');
    const combinedDateText = `${subject || ''}\n${cleanBodyForDate}`;
    const hasNumericInSubjectOrBody = hasExplicitNumericDate(subject || '') || hasExplicitNumericDate(cleanBodyForDate);
    const deterministicRelativeDate = hasNumericInSubjectOrBody ? null : resolveExplicitRelativeDeliveryDate(combinedDateText);
    const explicitSameDayRequested = Boolean(deterministicRelativeDate?.isSameDay) || /\b(para hoy|entrega hoy|mismo d[ií]a|hoy mismo|despacho hoy)\b/i.test(combinedDateText);
    const sanitizeIngestedDeliveryDate = (rawDate: string | null | undefined): string | null => {
      if (!rawDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(rawDate).trim())) return null;
      const cleanDate = String(rawDate).trim();
      if (cleanDate <= todayBogotaStr && !explicitSameDayRequested) return null;
      return cleanDate;
    };

    // Extract date from subject or body if present as fallback/override
    let targetDeliveryDate = sanitizeIngestedDeliveryDate(extractedData.deliveryDate);
    const deliveryDateSourcePhrase: string | null = deterministicRelativeDate?.matchedPhrase || null;
    let hasExplicitNumericSubjectDate = false;
    if (subject) {
      const dateMatchSlash = subject.match(/(\d{2})[\/-](\d{2})[\/-](\d{4})/);
      if (dateMatchSlash) {
        const day = dateMatchSlash[1];
        const month = dateMatchSlash[2];
        const year = dateMatchSlash[3];
        targetDeliveryDate = sanitizeIngestedDeliveryDate(`${year}-${month}-${day}`);
        hasExplicitNumericSubjectDate = true;
      } else {
        const dateMatchDash = subject.match(/(\d{4})[\/-](\d{2})[\/-](\d{2})/);
        if (dateMatchDash) {
          targetDeliveryDate = sanitizeIngestedDeliveryDate(`${dateMatchDash[1]}-${dateMatchDash[2]}-${dateMatchDash[3]}`);
          hasExplicitNumericSubjectDate = true;
        }
      }
    }
    if (!hasExplicitNumericSubjectDate && deterministicRelativeDate) {
      targetDeliveryDate = sanitizeIngestedDeliveryDate(deterministicRelativeDate.date);
    }
    const hasDeterministicDateOverride = Boolean((hasExplicitNumericSubjectDate || deterministicRelativeDate) && targetDeliveryDate);

    // 5. Build drafts for public.order_drafts (Opción B: Cada adjunto con productos es un borrador independiente)
    const draftsToInsert: any[] = [];
    
    // Filter attachments that extracted valid items unless none did
    const attachmentsWithItems = parsedAttachments.filter((att: any) => Array.isArray(att.items) && att.items.length > 0);
    const validAttachments = attachmentsWithItems.length > 0 ? attachmentsWithItems : parsedAttachments;

    const processItemsArray = (rawItems: any[], attIndex = 0, attName: string | null = null) => {
      return (Array.isArray(rawItems) ? rawItems : [])
        .filter((itm: any) => {
          if (!itm) return false;
          if (itm.isMetadata) return true;
          const numQty = parseFloat(String(itm.quantity || '').replace(',', '.'));
          // Poka-Yoke Escenario 433 SDD: descartar rigurosamente ítems con cantidad <= 0, vacía o NaN
          return !isNaN(numQty) && numQty > 0;
        })
        .map((itm: any) => {
        const rawDocumentUnit = itm.unit && String(itm.unit).trim() !== '' ? String(itm.unit).trim() : null;
        const rawOriginalName = String(itm.originalName || itm.name || '').trim();
        const matchNameQuery = rawOriginalName.replace(/\s*[xX]\s*\d+(?:\.\d+)?\s*(?:g|gr|grs|kg|kl|kls|lb|lbs|oz|ml|l|lt|lts|unid|unidades|und|unds)\b.*$/i, '').trim() || rawOriginalName;
        const nameLower = rawOriginalName.toLowerCase();
        let observations = itm.observations || '';
        let assignedUnit = rawDocumentUnit || '';

        if (!isKgUnitName(assignedUnit) && hasExplicitLibraWord(rawOriginalName)) {
          assignedUnit = 'Lb';
          if (!observations.toLowerCase().includes('libra')) {
            observations = `Solicitado en Libras. ${observations}`.trim();
          }
        } else if (!isKgUnitName(assignedUnit) && (nameLower.includes('litro') || nameLower.includes('litros') || nameLower.includes(' l ') || nameLower.includes(' lt ') || nameLower.endsWith(' l') || nameLower.endsWith(' lt'))) {
          assignedUnit = 'Litro';
          if (!observations.toLowerCase().includes('litro')) {
            observations = `Solicitado en Litros. ${observations}`.trim();
          }
        }

        let matchedProductId = itm.matched_product_id || null;
        let resolvedUnitPrice = itm.unit_price || 0;
        const explicitAccId = itm.plu || itm.accounting_id || itm.code || null;

        if (!matchedProductId && (matchNameQuery || explicitAccId)) {
          const baseMatch = findBestProductMatchDetails(matchNameQuery, globalDbProducts || [], [], explicitAccId);
          const matchedByAccountingId = /Identificador contable/i.test(baseMatch.matchReason);
          const aliasProductId =
            !explicitAccId && baseMatch.matchSource !== 'MEMORY' && !matchedByAccountingId
              ? (activeAliases[normalizeAliasKey(rawOriginalName)] || activeAliases[normalizeAliasKey(matchNameQuery)])
              : null;
          const aliasProd = aliasProductId ? activeProductById.get(aliasProductId) : null;
          const chosenProd = aliasProd || baseMatch.product;

          if (chosenProd) {
            matchedProductId = chosenProd.id;
            resolvedUnitPrice = 0;
            // Only populate unit from catalog when the document left it blank; never overwrite UN/UND/Bandeja
            if (!assignedUnit) {
              assignedUnit = chosenProd.unit_of_measure || 'Unidad';
            }
          }
        }

        return {
          ...itm,
          deliveryDate: sanitizeIngestedDeliveryDate(itm.deliveryDate),
          originalName: rawOriginalName,
          rawDocumentUnit,
          unit: assignedUnit || 'Unidad',
          matched_product_id: matchedProductId,
          unit_price: resolvedUnitPrice,
          observations,
          attachment_index: attIndex,
          source_attachment_name: attName
        };
      });
    };

    // Detect if attachments are spliced image screenshots or belong to the same PO
    const allAttachmentsAreImages = validAttachments.length > 0 && validAttachments.every((a: any) => {
      const n = (a.name || '').toLowerCase();
      return n.endsWith('.png') || n.endsWith('.jpg') || n.endsWith('.jpeg') || n.endsWith('.webp') || a.is_inline;
    });

    const uniquePos = [...new Set(validAttachments.map((a: any) => a.purchaseOrder).filter(Boolean))];
    const samePoAcrossAttachments = uniquePos.length <= 1;

    // Only split into separate drafts if they are multiple distinct documents with conflicting POs
    const shouldSplitIntoSeparateDrafts = validAttachments.length > 1 && !allAttachmentsAreImages && !samePoAcrossAttachments;

    if (shouldSplitIntoSeparateDrafts) {
      for (let index = 0; index < validAttachments.length; index++) {
        const att = validAttachments[index];
        const draftId = index === 0 ? draftUuid : crypto.randomUUID();
        const shortCode = `EML-${draftId.substring(0, 6).toUpperCase()}`;
        const attSubject = `[${shortCode}] [Adjunto ${index + 1}/${validAttachments.length}] ${subject}`.trim().replace(/\s+/g, ' ');
        const processedItems = processItemsArray(att.items || [], index, att.name || `Adjunto_${index + 1}`);
        const clientDetected = (att.clientInDocument || extractedData.clientInDocument || profile?.company_name || 'Desconocido').replace(/\*/g, '').trim();
        const hasValid = processedItems.length > 0;

        const attPo = att.purchaseOrder || extractedData.purchaseOrder || extractPurchaseOrderFromText(subject) || extractPurchaseOrderFromText(currentPlainText) || null;
        draftsToInsert.push({
          id: draftId,
          profile_id: profile ? profile.id : null,
          client_detected_name: clientDetected,
          source_email: senderEmail,
          email_subject: attSubject,
          email_body: currentPlainText,
          po_number: attPo,
          client_po_number: attPo,
          extracted_items: [
            {
              isMetadata: true,
              messageId: headers['message-id'] || headers['Message-ID'] || envelope.id || null,
              hostingerUid: payload.hostingerUid || null,
              purchaseOrder: attPo,
              purchase_order: attPo,
              poNumber: attPo,
              address: att.address || extractedData.address || null,
              addressDetected: addressDetected,
              deliverySlot: att.deliverySlot || finalDeliverySlot,
              deliveryDate: hasDeterministicDateOverride ? targetDeliveryDate : (sanitizeIngestedDeliveryDate(att.deliveryDate) || targetDeliveryDate || null),
              deliveryDateSourcePhrase,
              phone: att.phone || extractedData.phone || null,
              nit: att.nit || extractedData.nit || null,
              clientType: att.clientType || clientType,
              attachmentUrl: att.url || null,
              attachmentName: att.name || null,
              attachments: [att],
              autoRejectedReason: hasValid ? null : 'Sin productos ni requerimientos detectados',
              emailHtml: resolvedHtmlText || htmlText || null
            },
            ...processedItems
          ],
          status: 'pending'
        });
      }
    } else {
      const primarySource = validAttachments.length > 0 ? validAttachments[0] : extractedData;
      const shortCode = `EML-${draftUuid.substring(0, 6).toUpperCase()}`;
      const finalSubject = `[${shortCode}] ${subject}`.trim().replace(/\s+/g, ' ');
      
      // Helper anti-espejo: Si múltiples capturas generaron exactamente la misma lista idéntica de ítems (espejo redundante), deduplica
      const deduplicateMirrorItems = (items: any[]) => {
        if (!items || items.length === 0) return [];
        if (validAttachments.length > 1) {
          const firstAttItems = validAttachments[0]?.items || [];
          const allOtherAttachmentsAreMirror = validAttachments.slice(1).every((att: any) => {
            const currentItems = att.items || [];
            if (currentItems.length !== firstAttItems.length || currentItems.length === 0) return false;
            return currentItems.every((ci: any, idx: number) => {
              const fi = firstAttItems[idx];
              return fi && String(fi.originalName || fi.name).toLowerCase().trim() === String(ci.originalName || ci.name).toLowerCase().trim() && Number(fi.quantity) === Number(ci.quantity);
            });
          });

          if (allOtherAttachmentsAreMirror && firstAttItems.length > 0) {
            console.log(`[Email Inbound] Deduplicador Anti-Espejo activado: ${validAttachments.length} adjuntos generaron la misma lista idéntica de ${firstAttItems.length} productos. Se preserva una sola copia.`);
            return processItemsArray(firstAttItems, 0, validAttachments[0]?.name || 'Captura_1');
          }
        }
        return items;
      };

      const rawMergedItems = validAttachments.length > 0
        ? validAttachments.flatMap((att, idx) => processItemsArray(att.items || [], idx, att.name || `Captura_${idx + 1}`))
        : processItemsArray(Array.isArray(extractedData.items) ? extractedData.items : [], 0, null);

      const sourceItems = deduplicateMirrorItems(rawMergedItems);

      const clientDetected = (primarySource.clientInDocument || extractedData.clientInDocument || profile?.company_name || 'Desconocido').replace(/\*/g, '').trim();
      const hasValid = sourceItems.length > 0;
      const primaryPo = uniquePos[0] || primarySource.purchaseOrder || extractedData.purchaseOrder || extractPurchaseOrderFromText(subject) || extractPurchaseOrderFromText(currentPlainText) || null;

      draftsToInsert.push({
        id: draftUuid,
        profile_id: profile ? profile.id : null,
        client_detected_name: clientDetected,
        source_email: senderEmail,
        email_subject: finalSubject,
        email_body: currentPlainText,
        po_number: primaryPo,
        client_po_number: primaryPo,
        extracted_items: [
          {
            isMetadata: true,
            messageId: headers['message-id'] || headers['Message-ID'] || envelope.id || null,
            hostingerUid: payload.hostingerUid || null,
            purchaseOrder: primaryPo,
            purchase_order: primaryPo,
            poNumber: primaryPo,
            address: primarySource.address || extractedData.address || null,
            addressDetected: addressDetected,
            deliverySlot: primarySource.deliverySlot || finalDeliverySlot,
            deliveryDate: hasDeterministicDateOverride ? targetDeliveryDate : (sanitizeIngestedDeliveryDate(primarySource.deliveryDate) || targetDeliveryDate || null),
            deliveryDateSourcePhrase,
            phone: primarySource.phone || extractedData.phone || null,
            nit: primarySource.nit || extractedData.nit || null,
            clientType: primarySource.clientType || clientType,
            attachmentUrl: primarySource.url || attachmentUrl || null,
            attachmentName: primarySource.name || attachmentName || null,
            attachments: validAttachments.length > 0 ? validAttachments : (attachmentUrl ? [{ url: attachmentUrl, name: attachmentName || 'documento.pdf', items: [] }] : []),
            autoRejectedReason: hasValid ? null : 'Sin productos ni requerimientos detectados (No es un pedido transaccional)',
            emailHtml: resolvedHtmlText || htmlText || null
          },
          ...sourceItems
        ],
        status: 'pending'
      });
    }

    // =========================================================================
    // ESCENARIO 397 (GRIETA #1 ANTI-LOST-UPDATE): RE-LECTURA DE `mailId` EN VUELO
    // Rescata cualquier canal (`seenInChannels`) o log inyectado en el placeholder `[RAW_WEBHOOK]`
    // por las compuertas de 15m/5m mientras Gemini procesaba este correo.
    // =========================================================================
    let inFlightSeenChannels = mergeSeenChannels(incomingChannel);
    let inFlightLogs: any[] = [];
    if (mailId) {
      try {
        const { data: livePlaceholder } = await supabaseAdmin
          .from('order_drafts')
          .select('extracted_items')
          .eq('id', mailId)
          .single();
        const rawLive = livePlaceholder?.extracted_items;
        if (rawLive && typeof rawLive === 'object' && !Array.isArray(rawLive)) {
          inFlightSeenChannels = mergeSeenChannels(
            incomingChannel,
            rawLive.seenInChannels,
            rawLive.ingestChannel
          );
          if (Array.isArray(rawLive.reconcilerLog)) {
            inFlightLogs = [...rawLive.reconcilerLog];
          }
        }
      } catch (_) {}
    }

    for (const d of draftsToInsert) {
      if (Array.isArray(d.extracted_items)) {
        const m = d.extracted_items.find((x: any) => x && x.isMetadata);
        if (m) {
          m.ingestChannel = incomingChannel;
          m.seenInChannels = [...inFlightSeenChannels];
          if (inFlightLogs.length > 0) {
            m.reconcilerLog = [...(Array.isArray(m.reconcilerLog) ? m.reconcilerLog : []), ...inFlightLogs];
          }
        }
      }
    }

    // =========================================================================
    // INSTRUMENTO 4: CONCILIADOR DUAL-AGENT (GEMINI MAKER + DEEPSEEK CHECKER)
    // Especificación Canónica: SPEC.md Escenarios 396 y 397 (SDD v1.9.375)
    // =========================================================================
    const isReconcilerEnabled = process.env.ENABLE_DUAL_AGENT_RECONCILER !== 'false';
    const pendingDraftsForReconcile = draftsToInsert.filter((d) => d.status === 'pending');

    if (isReconcilerEnabled && pendingDraftsForReconcile.length > 0) {
      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: recent24hDrafts } = await supabaseAdmin
        .from('order_drafts')
        .select('id, profile_id, client_detected_name, source_email, email_subject, status, created_at, extracted_items')
        .gte('created_at', twentyFourHoursAgo)
        .neq('status', 'rejected');

      const finalDraftsToUpsert: any[] = [];
      let mailIdUsedInUpsert = false;

      for (const draft of draftsToInsert) {
        if (draft.status !== 'pending') {
          finalDraftsToUpsert.push(draft);
          if (mailId && draft.id === mailId) mailIdUsedInUpsert = true;
          continue;
        }

        const candidateSummaries = filterCandidateDraftsForClient(
          draft,
          recent24hDrafts || [],
          mailId
        );

        const incomingSummary = extractDraftSummary(draft);
        const reconcileResult = await evaluateDraftWithDeepSeekReconciler(
          {
            client_detected_name: incomingSummary.client_detected_name,
            source_email: draft.source_email || senderEmail,
            purchase_order: incomingSummary.purchase_order,
            delivery_date: incomingSummary.delivery_date,
            address: incomingSummary.address,
            email_subject: incomingSummary.email_subject,
            items: incomingSummary.items,
          },
          candidateSummaries
        );

        const metaObj = Array.isArray(draft.extracted_items)
          ? draft.extracted_items.find((x: any) => x && x.isMetadata)
          : null;

        if (reconcileResult.fallbackUsed) {
          console.warn(`[Instrumento 4 - DeepSeek Fallback] ${reconcileResult.reason}`);
          if (!draft.email_subject.includes('[REVISIÓN CENTINELA PENDIENTE]')) {
            draft.email_subject = `[REVISIÓN CENTINELA PENDIENTE] ${draft.email_subject}`;
          }
          if (metaObj) {
            metaObj.reconcilerFallback = true;
            metaObj.reconcilerReason = reconcileResult.reason;
            metaObj.ingestChannel = metaObj.ingestChannel || incomingChannel;
            metaObj.seenInChannels = mergeSeenChannels(metaObj.seenInChannels, inFlightSeenChannels, incomingChannel);
          }
          finalDraftsToUpsert.push(draft);
          if (mailId && draft.id === mailId) mailIdUsedInUpsert = true;
          continue;
        }

        if (reconcileResult.verdict === 'IGNORE_DUPLICATE') {
          console.log(`[Instrumento 4 - DeepSeek Checker] IGNORE_DUPLICATE para ${draft.client_detected_name} (Target: ${reconcileResult.target_draft_id}). Razón: ${reconcileResult.reason}`);
          // Registrar en bitácora del borrador original superviviente y fusionar seenInChannels
          if (reconcileResult.target_draft_id) {
            const targetRecord = (recent24hDrafts || []).find((r: any) => r.id === reconcileResult.target_draft_id);
            if (targetRecord && Array.isArray(targetRecord.extracted_items)) {
              const updatedItems = [...targetRecord.extracted_items];
              const targetMetaIdx = updatedItems.findIndex((x: any) => x && x.isMetadata);
              if (targetMetaIdx >= 0) {
                const prevTargetMeta = updatedItems[targetMetaIdx] || {};
                const prevLogs = Array.isArray(prevTargetMeta.reconcilerLog)
                  ? prevTargetMeta.reconcilerLog
                  : [];
                const mergedChannels = mergeSeenChannels(
                  prevTargetMeta.seenInChannels,
                  prevTargetMeta.ingestChannel,
                  inFlightSeenChannels,
                  incomingChannel
                );
                updatedItems[targetMetaIdx] = {
                  ...prevTargetMeta,
                  ingestChannel: prevTargetMeta.ingestChannel || mergedChannels[0] || incomingChannel,
                  seenInChannels: mergedChannels,
                  reconcilerLog: [
                    ...prevLogs,
                    ...inFlightLogs,
                    {
                      timestamp: new Date().toISOString(),
                      action: 'IGNORE_DUPLICATE',
                      channel: incomingChannel,
                      absorbed_from: recipientEmail,
                      reason: reconcileResult.reason,
                    },
                  ],
                };
                await supabaseAdmin
                  .from('order_drafts')
                  .update({ extracted_items: updatedItems })
                  .eq('id', reconcileResult.target_draft_id);
              }
            }
          }
          continue;
        }

        if (reconcileResult.verdict === 'UPDATE_DELTA') {
          console.log(`[Instrumento 4 - DeepSeek Checker] UPDATE_DELTA para ${draft.client_detected_name} (Target: ${reconcileResult.target_draft_id}). Razón: ${reconcileResult.reason}`);
          const targetRecord = reconcileResult.target_draft_id
            ? (recent24hDrafts || []).find((r: any) => r.id === reconcileResult.target_draft_id)
            : null;

          const prevMeta = targetRecord && Array.isArray(targetRecord.extracted_items)
            ? targetRecord.extracted_items.find((x: any) => x && x.isMetadata) || {}
            : {};
          const mergedDeltaChannels = mergeSeenChannels(
            prevMeta.seenInChannels,
            prevMeta.ingestChannel,
            metaObj?.seenInChannels,
            inFlightSeenChannels,
            incomingChannel
          );

          if (targetRecord && targetRecord.status === 'pending') {
            const prevItems = Array.isArray(targetRecord.extracted_items)
              ? targetRecord.extracted_items.filter((x: any) => x && !x.isMetadata)
              : [];
            const prevLogs = Array.isArray(prevMeta.reconcilerLog) ? prevMeta.reconcilerLog : [];

            if (metaObj) {
              metaObj.ingestChannel = prevMeta.ingestChannel || incomingChannel;
              metaObj.seenInChannels = mergedDeltaChannels;
              metaObj.reconcilerVerdict = 'UPDATE_DELTA';
              metaObj.reconcilerLog = [
                ...prevLogs,
                ...inFlightLogs,
                {
                  timestamp: new Date().toISOString(),
                  action: 'UPDATE_DELTA',
                  channel: incomingChannel,
                  absorbed_from: recipientEmail,
                  reason: reconcileResult.reason,
                  previous_items: prevItems,
                },
              ];
            }

            const baseSubj = (targetRecord.email_subject || draft.email_subject).replace(/^\[DELTA DETECTADO POR CENTINELA\]\s*/i, '');
            const updatedSubject = `[DELTA DETECTADO POR CENTINELA] ${baseSubj}`;

            await supabaseAdmin
              .from('order_drafts')
              .update({
                email_subject: updatedSubject,
                email_body: draft.email_body,
                extracted_items: draft.extracted_items,
                ...(draft.po_number ? { po_number: draft.po_number, client_po_number: draft.client_po_number || draft.po_number } : {}),
              })
              .eq('id', targetRecord.id);

            if (mailId && targetRecord.id === mailId) {
              mailIdUsedInUpsert = true;
            }
            continue;
          } else {
            // Si el borrador objetivo ya fue aprobado o no es editable, se inserta como nuevo con etiqueta de Delta
            if (!draft.email_subject.includes('[DELTA DETECTADO POR CENTINELA]')) {
              draft.email_subject = `[DELTA DETECTADO POR CENTINELA] ${draft.email_subject}`;
            }
            if (metaObj) {
              metaObj.ingestChannel = incomingChannel;
              metaObj.seenInChannels = mergedDeltaChannels;
              metaObj.reconcilerVerdict = 'UPDATE_DELTA';
              metaObj.reconcilerDelta = {
                target_draft_id: reconcileResult.target_draft_id,
                reason: reconcileResult.reason,
              };
            }
            finalDraftsToUpsert.push(draft);
            if (mailId && draft.id === mailId) mailIdUsedInUpsert = true;
            continue;
          }
        }

        // Verdict === 'INSERT_NEW'
        if (metaObj) {
          metaObj.ingestChannel = metaObj.ingestChannel || incomingChannel;
          metaObj.seenInChannels = mergeSeenChannels(metaObj.seenInChannels, inFlightSeenChannels, incomingChannel);
          metaObj.reconcilerVerdict = 'INSERT_NEW';
          metaObj.reconcilerFastPath = reconcileResult.fastPath;
        }
        finalDraftsToUpsert.push(draft);
        if (mailId && draft.id === mailId) mailIdUsedInUpsert = true;
      }

      // Si ningún borrador reutilizó el placeholder mailId ([RAW_WEBHOOK]), eliminarlo físicamente para evitar huérfanos
      if (mailId && !mailIdUsedInUpsert) {
        await supabaseAdmin.from('order_drafts').delete().eq('id', mailId);
      }

      if (finalDraftsToUpsert.length === 0) {
        console.log('[Instrumento 4] Todos los borradores entrantes fueron conciliados/absorbidos (IGNORE_DUPLICATE / UPDATE_DELTA). Finalizando limpiamente.');
        if (mailId) {
          await supabaseAdmin.from('mail').update({ status: 'success' }).eq('id', mailId);
        }
        return;
      }

      draftsToInsert.length = 0;
      draftsToInsert.push(...finalDraftsToUpsert);
    }

    const { data: insertedDrafts, error: draftError } = await supabaseAdmin
      .from('order_drafts')
      .upsert(draftsToInsert)
      .select();

    if (draftError) {
      console.error('[Email Inbound] Error saving draft:', draftError);
      return NextResponse.json({ error: draftError.message }, { status: 500 });
    }

    const newDraft = insertedDrafts?.[0] || { id: draftsToInsert[0]?.id };
    console.log('[Email Inbound] Draft(s) created successfully:', insertedDrafts?.map(d => d.id));
    supabaseAdmin.from('raw_emails').update({ status: 'success' }).eq('payload->>envelope->>from', fromField).then(()=>{}, ()=>{});

    // Auto-purga en segundo plano: Limpiar borradores antiguos (> 30 días) para mantener la BD ligera
    (async () => {
      try {
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        await supabaseAdmin
          .from('order_drafts')
          .delete()
          .lt('created_at', thirtyDaysAgo.toISOString())
          .in('status', ['approved', 'rejected']); // Purgar gestionados/rechazados viejos
      } catch (purgeErr) {
        console.warn('[Email Inbound] Auto-purge warning:', purgeErr);
      }
    })().catch(() => {});

    // 4. Send confirmation email to the client using Nodemailer
    // DESACTIVADO: Ahora los correos se envían manualmente después de la revisión del operario
    if (false && process.env.SMTP_USER && process.env.SMTP_PASS) {
      try {
        // Dynamic import to avoid edge runtime issues if applicable, though this is a Node.js route
        const nodemailer = require('nodemailer');
        const transporter = nodemailer.createTransport({
          service: 'gmail',
          auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS,
          },
        });

        const today = formatBogotaDate(new Date());
        
        // Cargar memoria de alias de productos
        const { data: aliasRecord } = await supabaseAdmin
          .from('app_settings')
          .select('value')
          .eq('key', 'ai_product_aliases')
          .maybeSingle();

        let aliases: Record<string, string> = {};
        if (aliasRecord?.value) {
          try {
            const rawAliases = typeof aliasRecord.value === 'string' ? JSON.parse(aliasRecord.value) : aliasRecord.value;
            aliases = normalizeAliasesMap(rawAliases);
          } catch (e) {
            console.error('[Email Inbound] Failed to parse aliases:', e);
          }
        }

        // Fetch active products once for in-memory smart matching
        let dbProducts: any[] = [];
        try {
          const { data: productsData } = await supabaseAdmin
            .from('products')
            .select('id, name, unit_of_measure')
            .eq('is_active', true);
          if (productsData) dbProducts = productsData;
        } catch (e) {
          console.error('[Email Inbound] Failed to fetch active products:', e);
        }

        // Formateador local de moneda (separador de miles con punto)
        const formatMoneyLocal = (num: number): string => {
          if (num === null || num === undefined || isNaN(num)) return '$0';
          const parts = Math.round(num).toFixed(0).split('.');
          parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
          return `$${parts.join(',')}`;
        };

        // Build items HTML and calculate total
        let itemsHtml = '';
        let totalOrderAmount = 0;
        let hasPendingPrices = false;
        const items = extractedData.items || [];
        
        for (const item of items) {
          let price = 0;
          let unit = '';
          const qty = item.quantity || 1;
          const searchName = item.originalName || item.name || '';
          
          if (searchName) {
            const cleanSearch = normalizeAliasKey(searchName);
            const aliasProductId = aliases[cleanSearch];
            let matchedProduct = null;

            if (aliasProductId) {
              matchedProduct = dbProducts.find(p => p.id === aliasProductId);
            }

            if (!matchedProduct) {
              const cleanText = (txt: string) => {
                return txt
                  .toLowerCase()
                  .normalize("NFD")
                  .replace(/[\u0300-\u036f]/g, "")
                  .replace(/[^a-z0-9\s]/g, "")
                  .trim();
              };

              const originalClean = cleanText(searchName);
              const originalWords = originalClean.split(/\s+/).filter(w => w.length > 1);

              let bestMatch: any = null;
              let highestScore = -999;

              for (const p of dbProducts) {
                const productClean = cleanText(p.name);
                
                if (productClean === originalClean) {
                  bestMatch = p;
                  highestScore = 9999;
                  break;
                }

                const productWords = productClean.split(/\s+/).filter(w => w.length > 1);
                const sharedWords = originalWords.filter(w => productWords.includes(w));
                
                if (sharedWords.length > 0) {
                  const extraWords = Math.abs(productWords.length - sharedWords.length);
                  const score = sharedWords.length * 10 - extraWords;
                  if (score > highestScore) {
                    highestScore = score;
                    bestMatch = p;
                  }
                }
              }

              // Exigir una puntuación mínima o coincidencia real para evitar mapeos erróneos (ej. "tipo" que asocie Ladrillos y Tomate Cherry)
              const hasOnlyGenericSharedWords = originalWords.filter(w => {
                const productClean = cleanText(bestMatch?.name || '');
                return productClean.split(/\s+/).includes(w);
              }).every(w => ['tipo', 'de', 'con', 'para', 'el', 'la', 'los', 'las', 'un', 'una', 'en'].includes(w));

              if (highestScore < 8 || hasOnlyGenericSharedWords) {
                bestMatch = null;
              }

              if (!bestMatch) {
                if (originalClean.length >= 3 && !['tipo', 'para', 'con'].includes(originalClean)) {
                  bestMatch = dbProducts.find((p: any) => {
                    const productClean = cleanText(p.name);
                    return productClean.includes(originalClean) || originalClean.includes(productClean);
                  });
                }
              }

              matchedProduct = bestMatch;
            }

            if (matchedProduct) {
              price = 0;
              unit = matchedProduct.unit_of_measure || '';
            }
          }
          
          const lineTotal = price * qty;
          totalOrderAmount += lineTotal;
          
          let lineTotalDisplay = '';
          if (price > 0) {
            lineTotalDisplay = formatMoneyLocal(lineTotal);
          } else {
            lineTotalDisplay = 'Por confirmar';
            hasPendingPrices = true;
          }

          const productNameDisplay = `${searchName || 'Producto'}${unit ? ` (${unit})` : ''}`;

          itemsHtml += `
            <tr style="border-bottom: 1px solid #E5E7EB;">
                <td style="padding: 12px 0; color: #111827; font-family: sans-serif; font-size: 14px;">${productNameDisplay}</td>
                <td style="padding: 12px 0; text-align: center; color: #4B5563; font-family: sans-serif; font-size: 14px; font-weight: bold;">${qty}</td>
                <td style="padding: 12px 0; text-align: right; color: #111827; font-family: sans-serif; font-size: 14px; font-weight: bold;">${lineTotalDisplay}</td>
            </tr>
          `;
        }
        
        let totalOrderDisplay = '';
        if (totalOrderAmount > 0) {
          totalOrderDisplay = `Total Aprox: ${formatMoneyLocal(totalOrderAmount)}`;
          if (hasPendingPrices) {
             totalOrderDisplay += ' <span style="font-size: 11px; color: #6B7280; font-weight: normal;">(+ Ítems por confirmar)</span>';
          }
        } else {
          totalOrderDisplay = 'Total: A confirmar en despacho';
        }

        let extractedClientName = extractedData.clientInDocument || '';
        const lowerName = extractedClientName.toLowerCase();
        if (lowerName.includes('no detectado') || lowerName.includes('desconocido') || lowerName.includes('no especificado') || lowerName.includes('none')) {
            extractedClientName = '';
        }
        
        const clientName = extractedClientName || profile?.company_name || profile?.contact_name || '';
        const draftIdStr = `EML-${newDraft.id.substring(0, 6).toUpperCase()}`;

        const emailHtml = `
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400..900;1,400..900&display=swap" rel="stylesheet">
<div style="font-family: 'Playfair Display', Georgia, serif; color: #286a36; padding: 40px; background-color: #ffffff; max-width: 600px; margin: auto;">
    <center>
        <img src="${(process.env.NEXT_PUBLIC_SITE_URL || 'https://www.frufresco.co').replace(/\/$/, '')}/logo-investments.png" width="150" style="margin-bottom: 20px;" alt="Investments Cortés Logo">
        <h1 style="color: #286a36; font-size: 28px; margin-bottom: 10px;">¡Gracias por tu compra${clientName ? `, ${clientName}` : ''}!</h1>
        <p style="font-size: 16px; color: #555; margin-top: 0;">Hemos recibido tu pedido con éxito y ya está en preparación.</p>
    </center>
    
    <div style="background: white; padding: 30px; border-radius: 15px; margin-top: 30px; border-left: 5px solid #1f9040; box-shadow: 0 4px 12px rgba(0,0,0,0.02);">
        <h3 style="color: #286a36; margin-top: 0; font-size: 18px; border-bottom: 1px solid #f0f0f0; padding-bottom: 10px;">Resumen del Pedido #${draftIdStr}</h3>
        <p style="font-size: 13px; color: #666; margin-bottom: 20px;"><b>Fecha:</b> ${today}</p>
        
        <table style="width: 100%; border-collapse: collapse; font-family: sans-serif; font-size: 14px;">
            <thead>
                <tr style="border-bottom: 2px solid #286a36; color: #286a36; text-align: left;">
                    <th style="padding: 10px 5px; font-weight: bold;">Producto</th>
                    <th style="padding: 10px 5px; font-weight: bold; text-align: center;">Cant.</th>
                    <th style="padding: 10px 5px; font-weight: bold; text-align: right;">Total</th>
                </tr>
            </thead>
            <tbody>
                ${itemsHtml}
            </tbody>
        </table>
        
        <div style="margin-top: 20px; padding-top: 15px; border-top: 2px solid #286a36; text-align: right;">
            <p style="font-size: 16px; color: #286a36; margin: 0; font-weight: 800;">
                <span>${totalOrderDisplay}</span>
            </p>
        </div>
    </div>

    <p style="margin-top: 30px; text-align: center; color: #666; font-size: 14px;">
        Te enviaremos otra notificación cuando tu pedido esté en camino.<br>
        Si tienes alguna duda o deseas realizar cambios, puedes responder a este correo.
    </p>
    
    <hr style="border: 0; border-top: 1px solid #1f9040; margin: 40px 0;">
    
    <center>
        <p style="font-size: 12px; color: #94a3b8; text-transform: uppercase; letter-spacing: 2px;">Investments Cortés SAS • Del Campo a tu Negocio</p>
    </center>
</div>
        `;

        // Respuesta automática deshabilitada. Ahora se envía manualmente desde la interfaz cuando el administrador lo decida.
        console.log('[Email Inbound] Automatic confirmation email is disabled. Admin will send manual receipt acknowledgment.');

      } catch (emailError) {
        console.error('[Email Inbound] Failed to send confirmation email:', emailError);
      }
    } else {
      console.log('[Email Inbound] SMTP credentials not set, skipping confirmation email.');
    }

          if (mailId) {
            await supabaseAdmin.from('mail').update({ status: 'success' }).eq('id', mailId);
          }
          console.log('[Email Inbound] Asynchronous processing finished successfully. Draft created:', newDraft.id);

        } catch (err: any) {
          console.error('[Email Inbound] Ingest error in background process:', err);
          if (mailId) {
            await supabaseAdmin.from('mail').update({ status: 'error', error_message: err?.message || 'Error parsing' }).eq('id', mailId);
          }
          await supabaseAdmin.from('order_drafts').insert([{
            email_subject: subject || 'Error en Ingesta',
            source_email: fromField || 'desconocido',
            status: 'rejected',
            extracted_items: { 
              error: err?.message || 'Fatal error in processMailAsync',
              stack: err?.stack,
              name: err?.name
            }
          }]);
          throw err;
        }
      };

      // Execute complete email parsing and AI extraction synchronously
      await processMailAsync();

      return NextResponse.json({ success: true, message: 'Email received and processed.', mailId: mailRecord?.id });

    } catch (err: any) {
      console.error('[Email Inbound] Webhook handler error:', err);
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
