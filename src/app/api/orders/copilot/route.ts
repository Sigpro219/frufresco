import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenerativeAI, type Content, type FunctionResponsePart } from '@google/generative-ai';
import { verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { getBogotaDateString } from '@/lib/dateUtils';
import { buildOrdersCopilotContext } from '@/lib/orders/ordersCopilotContextBuilder';
import { COPILOT_TOOL_DECLARATIONS, executeCopilotTool } from '@/lib/orders/ordersCopilotTools';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export interface CopilotInputMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface GeminiHistoryItem {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

/**
 * Sanitizes chat history for Gemini `startChat({ history })`:
 * - Locates the last non-empty `user` message as `lastUserMsg`.
 * - Drops leading `model` turns so history always starts with `user`.
 * - Merges consecutive identical roles (e.g. orphaned `user` turns after client errors).
 * - Ensures history ends with `model` (or is empty) before `chat.sendMessage(lastUserMsg)`.
 */
export function sanitizeGeminiHistory(messages: CopilotInputMessage[]): {
  history: GeminiHistoryItem[];
  lastUserMsg: string;
} {
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user' && messages[i].content.trim().length > 0) {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx === -1) {
    return { history: [], lastUserMsg: '' };
  }

  const lastUserMsg = messages[lastUserIdx].content.trim();
  const prior = messages
    .slice(0, lastUserIdx)
    .filter(m => m.content.trim().length > 0)
    .slice(-10);

  const collapsed: GeminiHistoryItem[] = [];
  for (const m of prior) {
    const geminiRole: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
    const text = m.content.trim();
    if (collapsed.length > 0 && collapsed[collapsed.length - 1].role === geminiRole) {
      collapsed[collapsed.length - 1].parts[0].text += `\n${text}`;
    } else {
      collapsed.push({ role: geminiRole, parts: [{ text }] });
    }
  }

  while (collapsed.length > 0 && collapsed[0].role !== 'user') {
    collapsed.shift();
  }
  if (collapsed.length > 0 && collapsed[collapsed.length - 1].role === 'user') {
    collapsed.pop();
  }

  return { history: collapsed, lastUserMsg };
}

function getSupabaseAdmin() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Supabase admin environment variables are missing');
  }
  return createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
}

export async function POST(req: Request) {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const auth = await verifyStaffBearer(req, supabaseAdmin);
    if (auth.ok === false) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const body = (await req.json()) as { messages?: unknown; targetDate?: unknown };
    const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
    const messages: CopilotInputMessage[] = rawMessages
      .filter(
        (m): m is CopilotInputMessage =>
          Boolean(m && typeof m === 'object' && 'content' in m && 'role' in m)
      )
      .map(m => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content || ''),
      }));
    const targetDate = typeof body?.targetDate === 'string' ? body.targetDate : undefined;

    const { history, lastUserMsg } = sanitizeGeminiHistory(messages);
    if (!lastUserMsg) {
      return NextResponse.json({ success: false, error: 'Mensaje requerido' }, { status: 400 });
    }

    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ success: false, error: 'Gemini API Key no configurada' }, { status: 500 });
    }

    const ctx = await buildOrdersCopilotContext({
      supabaseAdmin,
      targetDate,
      focusQuery: lastUserMsg,
    });

    const systemPrompt = `Eres el Copiloto Operativo de Pedidos, Correos, Inventario y Acuerdos de FruFresco (Ciclo Cerrado, Solo Lectura).
REGLAS ESTRICTAS:
1. Tu ÚNICA fuente de verdad es el SNAPSHOT OPERATIVO DE SUPABASE y tus 10 HERRAMIENTAS DE CONSULTA EN VIVO (Function Calling). Jamás inventes números de pedido, fechas, stocks, precios, correos ni clientes.
2. USO OBLIGATORIO DE HERRAMIENTAS: NUNCA digas "el snapshot no detalla los productos / pedidos / stock / precios / agregaciones". Invoca la herramienta correspondiente (puedes llamar varias en paralelo y resolver referencias del turno anterior):
   - Producto específico o en qué pedido va: query_product_demand.
   - Rankings, producto más/menos recurrente, top clientes, categorías, múltiples pedidos, hora de corte o comparativo vs ayer/semana pasada: query_daily_analytics.
   - Auditoría de anomalías (precios vs acuerdo vigente, acuerdos por vencer, ítems repetidos, cantidades atípicas, correos represados, PQR/reposiciones): query_operational_anomalies.
   - Faltantes por comprar o sobrantes sin demanda globales: query_inventory_gaps (o query_inventory_and_netting para un producto puntual).
   - Clientes habituales que no han pedido hoy: query_missing_clients.
   - Cierre de inventario: query_inventory_closing_status | Detalle de pedido/OC: query_order_details | Ficha cliente/bandeja: query_client_and_inbox | Tarifas: query_product_prices.
3. En Bandeja de Entrada Email distingue SIEMPRE con exactitud entre HOY, AYER y 48H, separando: Legalizados (approved), Pendientes por legalizar (pending) y Descartados/Rechazados (rejected). NUNCA sumes rejected como legalizados.
4. Prioriza alertas críticas: [DISCREPANCIA_FECHA], [DUPLICADO_POSIBLE], [CAIDA_ANORMAL], [BORRADOR_PENDIENTE], [FALTA_POR_PEDIR_VENCIDO] (por impacto COP), [ACUERDO_VENCIDO_CRITICO] (>30d), [ENTREGA_POST_VENCIMIENTO], ítems en $0 y Semáforo Andon de Inventario.
5. Cita siempre identificadores exactos (#sequence_id, #accounting_id para productos, fecha YYYY-MM-DD, estado, OC, asunto de correo). NUNCA uses la sigla "SKU", ni menciones "base_price" ni "inventory_stocks", ni uses emojis.
6. Responde en español conciso, directo y ejecutivo (viñetas cortas, sin relleno).

${ctx.promptText}`;

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      systemInstruction: systemPrompt,
      tools: [{ functionDeclarations: COPILOT_TOOL_DECLARATIONS }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 2048,
      },
    });

    const todayBogota = getBogotaDateString();
    const contents: Content[] = [
      ...history,
      { role: 'user', parts: [{ text: lastUserMsg }] },
    ];
    let result = await model.generateContent({ contents });
    const toolsUsed: string[] = [];

    for (let round = 0; round < 5; round++) {
      const calls = result.response.functionCalls();
      if (!calls || calls.length === 0) break;

      const modelParts = result.response.candidates?.[0]?.content?.parts;
      contents.push({
        role: 'model',
        parts:
          modelParts && modelParts.length > 0
            ? modelParts
            : calls.map(call => ({ functionCall: call })),
      });

      const responses: FunctionResponsePart[] = await Promise.all(
        calls.map(async call => {
          toolsUsed.push(call.name);
          let output: unknown;
          try {
            output = await executeCopilotTool(
              call.name,
              (call.args || {}) as Record<string, unknown>,
              {
                supabaseAdmin,
                defaultTargetDate: ctx.targetDate,
                todayBogota,
              }
            );
          } catch (toolErr: unknown) {
            const errMsg = toolErr instanceof Error ? toolErr.message : String(toolErr);
            console.error(`[Copilot Tool Error] ${call.name}:`, toolErr);
            output = { error: `Error ejecutando ${call.name}: ${errMsg}` };
          }
          return {
            functionResponse: {
              name: call.name,
              response: { result: output },
            },
          };
        })
      );

      contents.push({ role: 'user', parts: responses });
      result = await model.generateContent({ contents });
    }

    const reply =
      result.response.text().trim() ||
      'No pude completar la síntesis tras múltiples consultas; por favor especifica el cliente, producto o fecha.';

    return NextResponse.json({
      success: true,
      reply,
      toolsUsed,
      stats: ctx.stats,
      targetDate: ctx.targetDate,
      generatedAtBogota: ctx.generatedAtBogota,
      lastDraftReceivedAt: ctx.lastDraftReceivedAt,
      lastDraftReceivedAtBogota: ctx.lastDraftReceivedAtBogota,
    });
  } catch (err: unknown) {
    const msg =
      err instanceof Error
        ? err.message
        : err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
        ? (err as { message: string }).message
        : 'Error en Copiloto de Pedidos';
    console.error('[POST /api/orders/copilot] error:', err);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
