import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { buildWorldOfficeWorkbookBuffer } from '@/lib/hr/worldOfficePayrollExport';
import { formatBogotaDate } from '@/lib/dateUtils';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const MarkExportedSchema = z.object({
    batchId: z.string().uuid(),
});

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'wo_read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const { searchParams } = new URL(req.url);
        const periodId = searchParams.get('periodId');
        const batchId = searchParams.get('batchId');
        const settlementBatchKey = searchParams.get('settlementBatchKey');

        let batchQuery = supabaseAdmin
            .from('hr_payroll_wo_batches')
            .select('*')
            .neq('status', 'superseded');

        if (batchId) {
            batchQuery = batchQuery.eq('id', batchId);
        } else if (settlementBatchKey) {
            batchQuery = batchQuery.eq('settlement_batch_key', settlementBatchKey);
        } else if (periodId) {
            batchQuery = batchQuery.eq('period_id', periodId);
        } else {
            return NextResponse.json(
                { success: false, error: 'periodId, batchId o settlementBatchKey requerido.' },
                { status: 400 }
            );
        }

        const { data: batch } = await batchQuery.maybeSingle();
        if (!batch) {
            return NextResponse.json(
                { success: false, error: 'No existe lote contable World Office para este periodo (cierra el periodo primero).' },
                { status: 404 }
            );
        }

        const { data: entries } = await supabaseAdmin
            .from('hr_payroll_wo_entries')
            .select('*')
            .eq('batch_id', batch.id)
            .order('line_number', { ascending: true });

        const buf = buildWorldOfficeWorkbookBuffer({
            docType: batch.doc_type,
            prefix: batch.prefix,
            consecutive: batch.consecutive,
            batchDateDdMmYyyy: formatBogotaDate(batch.batch_date, { day: '2-digit', month: '2-digit', year: 'numeric' }),
            entries: entries || [],
        });

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'WO_PAYROLL_DOWNLOAD',
            module: 'PAYROLL',
            details: { batch_id: batch.id, total_debit: batch.total_debit, total_credit: batch.total_credit },
        });

        return new NextResponse(new Uint8Array(buf), {
            status: 200,
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': `attachment; filename="WO_${batch.prefix}_${batch.consecutive}.xlsx"`,
            },
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/payroll-wo-export', { module: 'hr/payroll-wo-export' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'wo_mark_exported');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const parsed = MarkExportedSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json({ success: false, error: 'batchId inválido.' }, { status: 400 });
        }

        const { data, error } = await supabaseAdmin
            .from('hr_payroll_wo_batches')
            .update({
                status: 'exported',
                exported_at: new Date().toISOString(),
                exported_by: auth.userId!,
            })
            .eq('id', parsed.data.batchId)
            .neq('status', 'superseded')
            .select()
            .single();

        if (error || !data) {
            return NextResponse.json({ success: false, error: error?.message || 'Lote no encontrado.' }, { status: 404 });
        }

        return NextResponse.json({ success: true, batch: data });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/payroll-wo-export', { module: 'hr/payroll-wo-export' });
    }
}
