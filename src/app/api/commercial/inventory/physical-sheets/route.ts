import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifySessionAndRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import type { PhysicalSheetType } from '@/lib/inventory/physical-sheet-parser';
import {
  getPhysicalSheetsSettingKey,
  getTargetColumnsForSheetType,
  parsePhysicalSheetDocs,
  type PhysicalSheetDocRecord,
} from '@/lib/inventory/physicalSheetDocs';

const BUCKET_NAME = 'inventory-evidence';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SheetTypeSchema = z.enum(['entrada', 'inv_manual', 'desperdicio', 'pedidos_desperdicio', 'donaciones', 'sobrepeso']);

const JsonRegistrationItemSchema = z.object({
  fileName: z.string().min(1),
  mimeType: z.string().optional().default('application/octet-stream'),
  fileSize: z.number().nonnegative().optional().default(0),
  storagePath: z.string().min(1),
  publicUrl: z.string().url(),
});

const JsonRegistrationBodySchema = z.object({
  balanceDate: z.string().regex(DATE_RE),
  sheetType: SheetTypeSchema,
  uploadedBy: z.string().optional().default('Operador Inventarios'),
  items: z.array(JsonRegistrationItemSchema).min(1),
});

async function appendDocsToAppSettings(
  balanceDate: string,
  newDocs: PhysicalSheetDocRecord[]
): Promise<PhysicalSheetDocRecord[]> {
  const supabaseAdmin = createAdminClient();
  const settingKey = getPhysicalSheetsSettingKey(balanceDate);
  const { data: existingRow } = await supabaseAdmin
    .from('app_settings')
    .select('value')
    .eq('key', settingKey)
    .maybeSingle();

  const existingDocs = parsePhysicalSheetDocs(existingRow?.value);
  const mergedDocs = [...existingDocs, ...newDocs];

  const { error: upsertErr } = await supabaseAdmin
    .from('app_settings')
    .upsert(
      {
        key: settingKey,
        value: mergedDocs,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );

  if (upsertErr) {
    throw new Error(upsertErr.message || 'No se pudo guardar el registro de planillas');
  }
  return mergedDocs;
}

export async function GET(req: Request) {
  try {
    const auth = await verifySessionAndRole(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const action = searchParams.get('action') || '';
    const supabaseAdmin = createAdminClient();

    if (action === 'signed-upload') {
      const rawName = searchParams.get('fileName') || 'planilla.pdf';
      const balanceDateRaw = searchParams.get('balanceDate') || getBogotaDateString();
      const balanceDate = DATE_RE.test(balanceDateRaw) ? balanceDateRaw : getBogotaDateString();
      const sheetParse = SheetTypeSchema.safeParse(searchParams.get('sheetType') || 'inv_manual');
      if (!sheetParse.success) {
        return NextResponse.json({ error: 'sheetType inválido' }, { status: 400 });
      }
      const cleanName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `physical-sheets/${balanceDate}/${sheetParse.data}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${cleanName}`;

      await supabaseAdmin.storage.createBucket(BUCKET_NAME, { public: true }).catch(() => null);
      const { data, error } = await supabaseAdmin.storage
        .from(BUCKET_NAME)
        .createSignedUploadUrl(storagePath);

      if (error || !data) {
        return NextResponse.json(
          { error: error?.message || 'No se pudo generar URL de carga' },
          { status: 500 }
        );
      }

      const { data: pubUrl } = supabaseAdmin.storage.from(BUCKET_NAME).getPublicUrl(storagePath);
      return NextResponse.json({
        success: true,
        path: storagePath,
        token: data.token,
        signedUrl: data.signedUrl,
        publicUrl: pubUrl.publicUrl,
      });
    }

    const dateParam = searchParams.get('date') || getBogotaDateString();
    if (!DATE_RE.test(dateParam)) {
      return NextResponse.json({ error: 'Parámetro date inválido (YYYY-MM-DD)' }, { status: 400 });
    }

    const settingKey = getPhysicalSheetsSettingKey(dateParam);
    const { data, error } = await supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', settingKey)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      date: dateParam,
      docs: parsePhysicalSheetDocs(data?.value),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error consultando planillas físicas' },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const auth = await verifySessionAndRole(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: 401 });
    }

    const contentType = req.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
      const rawBody: unknown = await req.json();
      const parsed = JsonRegistrationBodySchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: 'Payload inválido para registro de planillas', details: parsed.error.flatten() },
          { status: 400 }
        );
      }

      const { balanceDate, sheetType, uploadedBy, items } = parsed.data;
      const targetColumns = getTargetColumnsForSheetType(sheetType);
      const nowIso = new Date().toISOString();

      const newDocs: PhysicalSheetDocRecord[] = items.map((it) => ({
        id: crypto.randomUUID(),
        balance_date: balanceDate,
        sheet_type: sheetType,
        target_columns: targetColumns,
        file_name: it.fileName,
        mime_type: it.mimeType,
        file_size: it.fileSize,
        storage_path: it.storagePath,
        public_url: it.publicUrl,
        uploaded_by: uploadedBy || 'Operador Inventarios',
        created_at: nowIso,
      }));

      const allDocs = await appendDocsToAppSettings(balanceDate, newDocs);
      return NextResponse.json({ success: true, added: newDocs, docs: allDocs });
    }

    const formData = await req.formData();
    const balanceDateRaw = String(formData.get('balanceDate') || getBogotaDateString()).trim();
    if (!DATE_RE.test(balanceDateRaw)) {
      return NextResponse.json({ error: 'balanceDate inválido (YYYY-MM-DD)' }, { status: 400 });
    }

    const sheetParse = SheetTypeSchema.safeParse(formData.get('sheetType'));
    if (!sheetParse.success) {
      return NextResponse.json({ error: 'sheetType inválido' }, { status: 400 });
    }
    const sheetType: PhysicalSheetType = sheetParse.data;
    const uploadedBy = String(formData.get('uploadedBy') || 'Operador Inventarios').trim() || 'Operador Inventarios';
    const formFiles = formData.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);

    if (formFiles.length === 0) {
      return NextResponse.json({ error: 'No se adjuntaron archivos para almacenar.' }, { status: 400 });
    }

    const supabaseAdmin = createAdminClient();
    await supabaseAdmin.storage.createBucket(BUCKET_NAME, { public: true }).catch(() => null);

    const targetColumns = getTargetColumnsForSheetType(sheetType);
    const nowIso = new Date().toISOString();
    const newDocs: PhysicalSheetDocRecord[] = [];

    for (const file of formFiles) {
      const cleanName = (file.name || 'planilla.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `physical-sheets/${balanceDateRaw}/${sheetType}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${cleanName}`;
      const arrayBuffer = await file.arrayBuffer();
      const { error: uploadErr } = await supabaseAdmin.storage
        .from(BUCKET_NAME)
        .upload(storagePath, Buffer.from(arrayBuffer), {
          contentType: file.type || 'application/octet-stream',
          upsert: false,
        });

      if (uploadErr) {
        throw new Error(`Error subiendo ${file.name}: ${uploadErr.message}`);
      }

      const { data: pubUrl } = supabaseAdmin.storage.from(BUCKET_NAME).getPublicUrl(storagePath);
      newDocs.push({
        id: crypto.randomUUID(),
        balance_date: balanceDateRaw,
        sheet_type: sheetType,
        target_columns: targetColumns,
        file_name: file.name,
        mime_type: file.type || 'application/octet-stream',
        file_size: file.size,
        storage_path: storagePath,
        public_url: pubUrl.publicUrl,
        uploaded_by: uploadedBy,
        created_at: nowIso,
      });
    }

    const allDocs = await appendDocsToAppSettings(balanceDateRaw, newDocs);
    return NextResponse.json({ success: true, added: newDocs, docs: allDocs });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error almacenando planillas físicas' },
      { status: 500 }
    );
  }
}
