import { NextResponse } from 'next/server';
import { z } from 'zod';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { verifySessionAndRole } from '@/lib/auth';
import { executeWithObsolescenceGuard, getGeminiApiKey } from '@/lib/ai/aiModelConfig';
import {
    buildFallbackNarrative,
    type ClosingAuditPayload,
} from '@/lib/inventory/closingAuditReport';

const RankedItemSchema = z.object({
    accountingId: z.string(),
    productName: z.string(),
    quantityKg: z.number(),
});

const PostCutoffEventSchema = z.object({
    accountingId: z.string(),
    productName: z.string(),
    additionalSalesKg: z.number(),
    overweightSalesKg: z.number(),
    detailText: z.string(),
});

const DriftItemSchema = z.object({
    accountingId: z.string(),
    productName: z.string(),
    snapshotSalesKg: z.number(),
    liveSalesKg: z.number(),
    deltaSalesKg: z.number(),
    snapshotAdditionalKg: z.number(),
    liveAdditionalKg: z.number(),
    deltaAdditionalKg: z.number(),
    snapshotTotalSalesKg: z.number(),
    liveTotalSalesKg: z.number(),
    deltaTotalSalesKg: z.number(),
});

const ClosingAuditPayloadSchema = z.object({
    balanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    isSandbox: z.boolean(),
    closingStatus: z.enum(['locked', 'partial', 'open']),
    closedAtLabel: z.string().nullable(),
    closedByName: z.string().nullable(),
    closingNotes: z.string().nullable(),
    totals: z.object({
        activeProductsCount: z.number(),
        totalInitialStock: z.number(),
        totalPurchases: z.number(),
        totalPurchaseReturns: z.number(),
        totalRealPurchases: z.number(),
        totalSalesKg: z.number(),
        totalSalesUnitsWeight: z.number(),
        totalAdditionalSales: z.number(),
        totalOverweightSales: z.number(),
        totalUnremissionedSales: z.number(),
        totalEmployeeSales: z.number(),
        totalSales: z.number(),
        totalReturns: z.number(),
        totalWaste: z.number(),
        totalFoodBank: z.number(),
        totalCalculated: z.number(),
        totalPhysical: z.number(),
        totalMissing: z.number(),
        totalSurplus: z.number(),
    }),
    topMissing: z.array(RankedItemSchema),
    topSurplus: z.array(RankedItemSchema),
    postCutoffEvents: z.array(PostCutoffEventSchema),
    postClosingDrift: z.object({
        hasSnapshot: z.boolean(),
        hasDrift: z.boolean(),
        changedCount: z.number(),
        items: z.array(DriftItemSchema),
    }),
});

function buildExecutivePrompt(payload: ClosingAuditPayload): string {
    return `Eres el auditor ejecutivo de inventarios de FruFresco (Investments Cortés S.A.S., Bogotá).
Redacta un informe ejecutivo breve y claro en español (máximo 4 párrafos cortos, sin markdown, sin asteriscos, sin emojis) dirigido a la Jefatura de Inventarios a partir de este JSON congelado del balance diario:

${JSON.stringify(payload)}

REGLAS INNEGOCIABLES:
1. PROHIBIDO inventar, sumar por tu cuenta o modificar cualquier cifra del JSON. Cita únicamente los números exactos recibidos.
2. PROHIBIDO usar letras de columnas Excel (como "Col M", "Col P", "Col S") o jerga técnica de software (como "snapshot", "JSON", "SKU"). Usa nombres de negocio: "Venta del día", "Vta. Adicional", "Peso Adic. Envío", "Compra Real", "Conteo Físico", "Inventario Calculado".
3. Párrafo 1: Estado de la jornada y resumen exacto de Compra Real, Venta del día, Vta. Adicional, Peso Adic. Envío y Venta Total.
4. Párrafo 2: Conciliación del balance (Inventario Calculado vs Conteo Físico, Faltantes, Sobrantes y Mermas), mencionando los 2 o 3 productos con mayor faltante o sobrante si existen (usando #ID y nombre).
5. Párrafo 3: Auditoría Post-Cierre — indica explícitamente si hubo 0 variaciones desde el cierre o si se detectaron variaciones posteriores al cierre y cuáles fueron las principales.
6. Párrafo 4: Una recomendación operativa concreta de cierre para la jornada siguiente.`;
}

export async function POST(req: Request) {
    const auth = await verifySessionAndRole(req);
    if (!auth.authorized) {
        return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: 401 });
    }

    let rawBody: unknown;
    try {
        rawBody = await req.json();
    } catch {
        return NextResponse.json({ error: 'Cuerpo JSON inválido' }, { status: 400 });
    }

    const parsed = ClosingAuditPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
        return NextResponse.json(
            { error: 'Payload de cierre inválido', details: parsed.error.flatten() },
            { status: 400 }
        );
    }

    const payload: ClosingAuditPayload = {
        ...parsed.data,
        closedAtLabel: parsed.data.closedAtLabel ?? null,
        closedByName: parsed.data.closedByName ?? null,
        closingNotes: parsed.data.closingNotes ?? null,
    };
    const apiKey = getGeminiApiKey();

    if (!apiKey) {
        return NextResponse.json({
            success: true,
            narrative: buildFallbackNarrative(payload),
            source: 'deterministic_fallback',
        });
    }

    try {
        const result = await executeWithObsolescenceGuard(
            async (modelName, keyToUse) => {
                const genAI = new GoogleGenerativeAI(keyToUse);
                const model = genAI.getGenerativeModel({ model: modelName });
                const response = await model.generateContent(buildExecutivePrompt(payload));
                const text = response.response.text()?.trim() || '';
                if (!text) throw new Error('Respuesta vacía del modelo');
                return { text, modelName };
            },
            {
                apiKey,
                moduleName: 'inventory',
                operationName: 'closing_audit_report',
                timeoutMs: 25000,
            }
        );

        return NextResponse.json({
            success: true,
            narrative: result.text,
            source: 'gemini',
            model: result.modelName,
        });
    } catch {
        return NextResponse.json({
            success: true,
            narrative: buildFallbackNarrative(payload),
            source: 'deterministic_fallback',
        });
    }
}
