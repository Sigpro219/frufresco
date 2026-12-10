import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { insertAuditLogSafe, verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { getBogotaDateString } from '@/lib/dateUtils';
import {
    buildRejectedCreditNotePqrTag,
    extractShortPqrIdFromReason,
    isRoleAllowedToReviewCreditNotes,
} from '@/lib/commercial/creditNoteReviewUtils';

export const dynamic = 'force-dynamic';

function getSupabaseAdmin() {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey) {
        throw new Error('Faltan credenciales administrativas de Supabase en el servidor.');
    }
    return createClient(supabaseUrl, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false },
    });
}

/**
 * POST /api/commercial/credit-notes/review
 * Compuerta Comercial F15 para Notas Crédito originadas en Calidad (`pqr_nota_credito`).
 * - approve: pasa las filas del grupo a status='approved' liberando Corte ADJ y actualiza orders.admin_notes.
 * - reject: exige motivo >= 5 chars, marca status='rejected' y reabre la PQR vinculada como 'in_progress' + 'urgent'.
 */
export async function POST(req: Request) {
    try {
        const supabaseAdmin = getSupabaseAdmin();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (auth.ok === false) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
        }

        if (!isRoleAllowedToReviewCreditNotes(auth.role)) {
            return NextResponse.json(
                {
                    success: false,
                    error: 'Acceso denegado: tu rol operativo/Calidad no puede autorizar ni rechazar Notas Crédito comerciales.',
                },
                { status: 403 }
            );
        }

        const body = await req.json().catch(() => ({}));
        const action = String(body?.action || '').trim();
        const returnIds = Array.isArray(body?.returnIds)
            ? body.returnIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
            : [];
        const pqrIdInput = typeof body?.pqrId === 'string' && body.pqrId.trim().length > 0 ? body.pqrId.trim() : null;
        const justification = typeof body?.justification === 'string' ? body.justification.trim() : '';

        if (action !== 'approve' && action !== 'reject') {
            return NextResponse.json({ success: false, error: `Acción inválida: ${action}` }, { status: 400 });
        }
        if (returnIds.length === 0) {
            return NextResponse.json({ success: false, error: 'Se requiere al menos un returnId.' }, { status: 400 });
        }
        if (action === 'reject' && justification.length < 5) {
            return NextResponse.json(
                { success: false, error: 'Debes ingresar un motivo de rechazo de al menos 5 caracteres.' },
                { status: 400 }
            );
        }

        // Load target billing_returns rows (resilient if pqr_id column isn't migrated yet)
        let returnsRows: any[] = [];
        const { data: withPqrId, error: withPqrErr } = await supabaseAdmin
            .from('billing_returns')
            .select('id, order_id, pqr_id, reason, notes, status, source, calculated_amount')
            .in('id', returnIds);

        if (withPqrErr && (withPqrErr.code === '42703' || String(withPqrErr.message || '').includes('pqr_id'))) {
            const { data: fallbackRows, error: fbErr } = await supabaseAdmin
                .from('billing_returns')
                .select('id, order_id, reason, notes, status, source, calculated_amount')
                .in('id', returnIds);
            if (fbErr) throw fbErr;
            returnsRows = fallbackRows || [];
        } else if (withPqrErr) {
            throw withPqrErr;
        } else {
            returnsRows = withPqrId || [];
        }

        const pendingRows = returnsRows.filter(
            (r) => r.source === 'pqr_nota_credito' && r.status === 'pending_review'
        );
        if (pendingRows.length === 0) {
            return NextResponse.json(
                { success: false, error: 'No hay Notas Crédito en estado pending_review para procesar.' },
                { status: 409 }
            );
        }

        const nowIso = new Date().toISOString();
        const bogotaDateNow = getBogotaDateString();
        const pendingIds = pendingRows.map((r) => r.id);
        const orderId = pendingRows.find((r) => r.order_id)?.order_id || null;
        const shortPqrId = extractShortPqrIdFromReason(pendingRows.find((r) => r.reason)?.reason);
        let resolvedPqrId = pqrIdInput || pendingRows.find((r) => r.pqr_id)?.pqr_id || null;

        // Deterministic fallback lookup for linked PQR when pqr_id wasn't populated
        if (!resolvedPqrId && orderId) {
            const { data: orderPqrs } = await supabaseAdmin
                .from('customer_service_pqrs')
                .select('id, created_at')
                .eq('order_id', orderId)
                .order('created_at', { ascending: false });
            if (orderPqrs && orderPqrs.length > 0) {
                if (shortPqrId) {
                    const matched = orderPqrs.find((p: any) =>
                        String(p.id || '').toLowerCase().startsWith(shortPqrId)
                    );
                    resolvedPqrId = matched?.id || orderPqrs[0].id;
                } else {
                    resolvedPqrId = orderPqrs[0].id;
                }
            }
        }

        if (action === 'approve') {
            const { error: approveErr } = await supabaseAdmin
                .from('billing_returns')
                .update({
                    status: 'approved',
                    resolved_at: nowIso,
                })
                .in('id', pendingIds);

            if (approveErr) throw approveErr;

            // Update orders.admin_notes tag from pending commercial review to approved
            if (orderId) {
                const { data: ordRow } = await supabaseAdmin
                    .from('orders')
                    .select('admin_notes')
                    .eq('id', orderId)
                    .maybeSingle();

                if (ordRow?.admin_notes) {
                    const updatedNotes = String(ordRow.admin_notes).replace(
                        /\[NOTA_CREDITO_PQR[^\]]*\]:[^\n]*/gi,
                        `[NOTA_CREDITO_PQR${shortPqrId ? ` #${shortPqrId.toUpperCase()}` : ''} | APROBADA COMERCIAL (${bogotaDateNow}) por ${auth.actorName}]: Nota Crédito liberada a Corte ADJ.`
                    );
                    await supabaseAdmin
                        .from('orders')
                        .update({ admin_notes: updatedNotes })
                        .eq('id', orderId);
                }
            }

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'F15_APPROVE_CREDIT_NOTE',
                module: 'commercial_credit_note_gate',
                collaboratorName: auth.actorName,
                collaboratorId: auth.userId,
                details: {
                    return_ids: pendingIds,
                    order_id: orderId,
                    pqr_id: resolvedPqrId,
                    total_amount: pendingRows.reduce((s, r) => s + (Number(r.calculated_amount) || 0), 0),
                    bogota_date: bogotaDateNow,
                },
            });

            return NextResponse.json({
                success: true,
                action: 'approve',
                approvedCount: pendingIds.length,
                pqrId: resolvedPqrId,
            });
        }

        // action === 'reject'
        const { error: rejectErr } = await supabaseAdmin
            .from('billing_returns')
            .update({
                status: 'rejected',
                resolved_at: nowIso,
            })
            .in('id', pendingIds);

        if (rejectErr) throw rejectErr;

        // Reopen linked PQR as urgent in Quality
        let pqrReopened = false;
        if (resolvedPqrId) {
            const { data: pqrRow } = await supabaseAdmin
                .from('customer_service_pqrs')
                .select('id, resolution_notes')
                .eq('id', resolvedPqrId)
                .maybeSingle();

            if (pqrRow) {
                const rejectTag = buildRejectedCreditNotePqrTag({
                    bogotaDate: bogotaDateNow,
                    actorName: auth.actorName,
                    reason: justification,
                });
                const prevNotes = String(pqrRow.resolution_notes || '').trim();
                const nextNotes = prevNotes ? `${rejectTag}\n\n${prevNotes}` : rejectTag;

                const { error: pqrUpdErr } = await supabaseAdmin
                    .from('customer_service_pqrs')
                    .update({
                        status: 'in_progress',
                        priority: 'urgent',
                        resolved_at: null,
                        resolution_notes: nextNotes,
                    })
                    .eq('id', resolvedPqrId);

                if (pqrUpdErr) throw pqrUpdErr;
                pqrReopened = true;
            }
        }

        if (orderId) {
            const { data: ordRow } = await supabaseAdmin
                .from('orders')
                .select('admin_notes')
                .eq('id', orderId)
                .maybeSingle();

            if (ordRow?.admin_notes) {
                const updatedNotes = String(ordRow.admin_notes).replace(
                    /\[NOTA_CREDITO_PQR[^\]]*\]:[^\n]*/gi,
                    `[NOTA_CREDITO_PQR_RECHAZADA${shortPqrId ? ` #${shortPqrId.toUpperCase()}` : ''} | ${bogotaDateNow} | ${auth.actorName}]: ${justification}`
                );
                await supabaseAdmin
                    .from('orders')
                    .update({ admin_notes: updatedNotes })
                    .eq('id', orderId);
            }
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'F15_REJECT_CREDIT_NOTE',
            module: 'commercial_credit_note_gate',
            collaboratorName: auth.actorName,
            collaboratorId: auth.userId,
            details: {
                return_ids: pendingIds,
                order_id: orderId,
                pqr_id: resolvedPqrId,
                pqr_reopened: pqrReopened,
                justification,
                bogota_date: bogotaDateNow,
            },
        });

        return NextResponse.json({
            success: true,
            action: 'reject',
            rejectedCount: pendingIds.length,
            pqrId: resolvedPqrId,
            pqrReopened,
        });
    } catch (err: any) {
        console.error('[F15 credit-notes/review] Error:', err);
        return NextResponse.json(
            { success: false, error: err?.message || 'Error interno procesando revisión de Nota Crédito.' },
            { status: 500 }
        );
    }
}
