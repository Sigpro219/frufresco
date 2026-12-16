import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { createAdminClient } from '@/lib/supabase';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { buildCaseDossier } from '@/lib/audit/caseDossierBuilder';
import { executeWithObsolescenceGuard } from '@/lib/ai/aiModelConfig';

export const dynamic = 'force-dynamic';

function loadFunctionalKbSafe(): {
    atlasModules: string[];
    scenarios: Array<{ id: string; title: string; summary: string }>;
} {
    try {
        const kbPath = path.join(process.cwd(), 'src', 'generated', 'functional-kb.json');
        if (!fs.existsSync(kbPath)) {
            return { atlasModules: [], scenarios: [] };
        }
        const raw = fs.readFileSync(kbPath, 'utf8');
        const parsed = JSON.parse(raw);
        return {
            atlasModules: Array.isArray(parsed?.atlasModules) ? parsed.atlasModules : [],
            scenarios: Array.isArray(parsed?.scenarios) ? parsed.scenarios : [],
        };
    } catch {
        return { atlasModules: [], scenarios: [] };
    }
}

export async function POST(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const actor = await resolveGovernanceActor(req, supabaseAdmin);
        if (!actor.ok) {
            return NextResponse.json({ error: actor.error }, { status: actor.status });
        }
        if (!actor.canManageGovernance) {
            return NextResponse.json(
                { error: 'El Asistente de Investigación está reservado para el perfil de Gobernanza.' },
                { status: 403 }
            );
        }

        const body = await req.json();
        const messages: Array<{ role: 'user' | 'assistant'; content: string }> = Array.isArray(body?.messages)
            ? body.messages
            : [];
        const orderRef = body?.orderRef ? String(body.orderRef).trim() : '';
        const traceCode = body?.traceCode ? String(body.traceCode).trim() : '';

        const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.content?.trim() || '';
        if (!lastUserMessage && !orderRef && !traceCode) {
            return NextResponse.json(
                { error: 'Escribe una pregunta o indica un número de pedido o código de caso.' },
                { status: 400 }
            );
        }

        // Auto-detect order number or GF-XXXX in message if not passed explicitly
        const detectedOrder =
            orderRef ||
            lastUserMessage.match(/#?(\d{4}[_-]\d{3,6}|REM[-_]\d{3,6}|\d{3,6})/i)?.[1] ||
            '';
        const detectedTrace =
            traceCode ||
            lastUserMessage.match(/\b(GF-[0-9A-Z]{4})\b/i)?.[1] ||
            '';

        const [dossierRes, kb] = await Promise.all([
            buildCaseDossier(supabaseAdmin, {
                orderRef: detectedOrder,
                traceCode: detectedTrace,
            }),
            Promise.resolve(loadFunctionalKbSafe()),
        ]);

        // Select most relevant scenarios by keyword overlap + structural ones
        const queryWords = `${lastUserMessage} ${detectedOrder} ${detectedTrace}`
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length >= 4);

        const scoredScenarios = kb.scenarios
            .map((sc) => {
                const hay = `${sc.title} ${sc.summary}`.toLowerCase();
                let score = 0;
                for (const w of queryWords) {
                    if (hay.includes(w)) score += 2;
                }
                if (['477', '521', '644', '466', '482'].includes(sc.id)) score += 1;
                return { sc, score };
            })
            .sort((a, b) => b.score - a.score)
            .slice(0, 14)
            .map((x) => `${x.sc.title}: ${x.sc.summary}`);

        const systemPrompt = `Eres el Asistente de Investigación Operativa de FruFresco, diseñado exclusivamente para Julissa (Jefe Administrativo, perfil NO técnico).
REGLAS ESTRICTAS DE RESPUESTA:
1. Habla 100% en español cotidiano de operación. PROHIBIDO mencionar código fuente, rutas de archivos, endpoints, nombres de tablas SQL, JSON, SKU, base_price o jerga de programación.
2. Nunca entregues citas literales ni texto interno de documentación técnica; explica siempre la regla de negocio con palabras sencillas.
3. Clasifica tu hallazgo exactamente en UNA de estas 3 categorías al inicio:
   - "Error Operativo": un usuario cometió un error de captura, fecha, aprobación o logística.
   - "Regla de Negocio": el sistema actuó correctamente según una regla vigente (por ejemplo, corte 1:00 p. m., pedido sin acuerdo, fecha de entrega).
   - "Violación al Flujo de Proceso": el comportamiento observado contradice la regla esperada del negocio y requiere revisión de desarrollo.
4. Si concluyes "Violación al Flujo de Proceso", incluye una sección corta llamada "Qué pedirle a desarrollo:" con únicamente la descripción humana clara del problema + el # de Pedido o Código de caso GF-XXXX (sin paquetes técnicos ni diagnóstico de código).
5. Si el expediente incluye una nota honesta sobre fechas anteriores al 2026-12-07, menciónala con transparencia sin inventar datos.

Responde siempre en formato JSON válido con esta estructura exacta:
{
  "verdictCategory": "Error Operativo" | "Regla de Negocio" | "Violación al Flujo de Proceso",
  "headline": "Frase corta de conclusión",
  "explanation": "Explicación clara en lenguaje cotidiano de qué ocurrió paso a paso según el expediente real.",
  "nextStep": "Qué debe hacer Julissa ahora (o qué pedirle a desarrollo con el #Pedido / GF-XXXX)."
}`;

        const userContext = `Pregunta de Julissa: ${lastUserMessage || 'Analiza este caso'}
Referencia consultada: ${dossierRes.summaryLabel}
Expediente encontrado: ${dossierRes.found ? 'Sí' : 'No'}
${dossierRes.blackboxNote ? `Nota de cobertura: ${dossierRes.blackboxNote}` : ''}
Datos reales del expediente:
${JSON.stringify(dossierRes.dossier)}

Reglas funcionales aplicables de FruFresco:
${scoredScenarios.join('\n\n')}`;

        const aiResult = await executeWithObsolescenceGuard(
            async (modelName, apiKey) => {
                if (!apiKey) throw new Error('Clave de IA no configurada en el servidor.');
                const genAI = new GoogleGenerativeAI(apiKey);
                const model = genAI.getGenerativeModel({
                    model: modelName,
                    generationConfig: { responseMimeType: 'application/json' },
                });
                const res = await model.generateContent([systemPrompt, userContext]);
                return res.response.text();
            },
            {
                operationName: 'system_governance_copilot',
                moduleName: 'GOVERNANCE',
            }
        );

        let parsedVerdict: {
            verdictCategory: string;
            headline: string;
            explanation: string;
            nextStep: string;
        };
        try {
            parsedVerdict = JSON.parse(String(aiResult));
        } catch {
            parsedVerdict = {
                verdictCategory: 'Regla de Negocio',
                headline: 'Análisis completado',
                explanation: String(aiResult),
                nextStep: 'Revisa los datos anteriores o consulta con el área correspondiente.',
            };
        }

        return NextResponse.json({
            verdict: parsedVerdict,
            dossierFound: dossierRes.found,
            summaryLabel: dossierRes.summaryLabel,
            blackboxNote: dossierRes.blackboxNote,
        });
    } catch (err: any) {
        console.error('[System Copilot POST] Error:', err);
        return NextResponse.json(
            { error: err?.message || 'No se pudo completar la investigación en este momento.' },
            { status: 500 }
        );
    }
}
