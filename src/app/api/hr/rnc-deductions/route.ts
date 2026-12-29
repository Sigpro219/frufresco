import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { buildLoanSchedule } from '@/lib/hr/loanCalculator';
import { getBogotaDateString } from '@/lib/dateUtils';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function extractRcaMetadata(notes: string): any | null {
    const markerIdx = notes.indexOf('[RCA_METADATA:');
    if (markerIdx === -1) return null;
    const braceStart = notes.indexOf('{', markerIdx);
    if (braceStart === -1) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = braceStart; i < notes.length; i++) {
        const ch = notes[i];
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { escaped = true; continue; }
        if (ch === '"') { inString = !inString; continue; }
        if (!inString) {
            if (ch === '{') depth++;
            else if (ch === '}') {
                depth--;
                if (depth === 0) {
                    try { return JSON.parse(notes.slice(braceStart, i + 1)); } catch { return null; }
                }
            }
        }
    }
    return null;
}

const PatchRncSchema = z.discriminatedUnion('action', [
    z.object({
        action: z.literal('map_collaborator'),
        rnc_id: z.string().uuid(),
        collaborator_id: z.string().uuid(),
        review_notes: z.string().max(400).optional(),
    }),
    z.object({
        action: z.literal('approve_for_payroll'),
        rnc_id: z.string().uuid(),
        approved_amount_cop: z.number().min(0),
        review_notes: z.string().max(400).optional(),
    }),
    z.object({
        action: z.literal('postpone'),
        rnc_id: z.string().uuid(),
        review_notes: z.string().min(3).max(400),
    }),
    z.object({
        action: z.literal('defer_to_loan'),
        rnc_id: z.string().uuid(),
        installments_count: z.number().int().min(1).max(24),
        first_period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        review_notes: z.string().max(400).optional(),
    }),
    z.object({
        action: z.literal('waive'),
        rnc_id: z.string().uuid(),
        review_notes: z.string().min(3).max(400),
    }),
]);

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { data, error } = await supabaseAdmin
            .from('hr_rnc_deductions')
            .select('*, collaborators(id, contact_name, document_id)')
            .order('incident_date', { ascending: false })
            .limit(300);

        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        return NextResponse.json({ success: true, items: data || [] });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/rnc-deductions', { module: 'hr/rnc-deductions' });
    }
}

/**
 * POST /api/hr/rnc-deductions: Sincroniza PQRS resueltas con [RCA_METADATA: {...}]
 */
export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const { data: pqrs } = await supabaseAdmin
            .from('customer_service_pqrs')
            .select('id, order_id, created_at, resolution_notes, status')
            .eq('status', 'resolved')
            .ilike('resolution_notes', '%[RCA_METADATA:%')
            .order('created_at', { ascending: false })
            .limit(200);

        let insertedCount = 0;
        for (const pqr of pqrs || []) {
            const meta = extractRcaMetadata(String(pqr.resolution_notes || ''));
            if (!meta) continue;

            const totalDeduction = Number(meta?.deductionAmount || meta?.deduction_amount_cop || 0);
            let entities = Array.isArray(meta?.imputedEntities)
                ? meta.imputedEntities
                : Array.isArray(meta?.responsible_entities)
                    ? meta.responsible_entities
                    : [];

            if (entities.length === 0 && (meta?.imputedEntityId || meta?.imputedEntityName) && totalDeduction > 0) {
                entities = [{
                    id: meta.imputedEntityId || '',
                    name: meta.imputedEntityName || 'Sin identificar',
                    sharePercent: 100,
                }];
            }

            for (const ent of entities) {
                const rawId = String(ent?.id || '').trim();
                const sharePct = Number(ent?.sharePercent ?? ent?.share_percent ?? 100);
                const amount = Math.round(Number(ent?.amount_cop || (totalDeduction * sharePct) / 100));
                if (amount <= 0) continue;

                const isUuid = UUID_REGEX.test(rawId);
                const incidentDate = getBogotaDateString(pqr.created_at);

                if (isUuid) {
                    const { data: existing } = await supabaseAdmin
                        .from('hr_rnc_deductions')
                        .select('id')
                        .eq('pqr_id', pqr.id)
                        .eq('collaborator_id', rawId)
                        .maybeSingle();
                    if (!existing) {
                        const { error } = await supabaseAdmin.from('hr_rnc_deductions').insert({
                            pqr_id: pqr.id,
                            order_id: pqr.order_id ?? null,
                            collaborator_id: rawId,
                            raw_entity_label: String(ent?.name || rawId),
                            incident_date: incidentDate,
                            original_amount_cop: amount,
                            share_percent: sharePct,
                            status: 'pending_hr_review',
                        });
                        if (!error) insertedCount++;
                    }
                } else {
                    const label = String(ent?.name || rawId || 'Sin identificar').slice(0, 140);
                    const { data: existing } = await supabaseAdmin
                        .from('hr_rnc_deductions')
                        .select('id')
                        .eq('pqr_id', pqr.id)
                        .is('collaborator_id', null)
                        .eq('raw_entity_label', label)
                        .maybeSingle();
                    if (!existing) {
                        const { error } = await supabaseAdmin.from('hr_rnc_deductions').insert({
                            pqr_id: pqr.id,
                            order_id: pqr.order_id ?? null,
                            collaborator_id: null,
                            raw_entity_label: label,
                            incident_date: incidentDate,
                            original_amount_cop: amount,
                            share_percent: sharePct,
                            status: 'pending_collaborator_map',
                        });
                        if (!error) insertedCount++;
                    }
                }
            }
        }

        return NextResponse.json({ success: true, syncedCount: insertedCount });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/rnc-deductions', { module: 'hr/rnc-deductions' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const parsed = PatchRncSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;
        const nowIso = new Date().toISOString();

        if (body.action === 'map_collaborator') {
            const { data, error } = await supabaseAdmin
                .from('hr_rnc_deductions')
                .update({
                    collaborator_id: body.collaborator_id,
                    status: 'pending_hr_review',
                    reviewed_by: auth.userId!,
                    reviewed_at: nowIso,
                    review_notes: body.review_notes ?? null,
                })
                .eq('id', body.rnc_id)
                .eq('status', 'pending_collaborator_map')
                .select()
                .single();
            if (error || !data) return NextResponse.json({ success: false, error: error?.message || 'Registro no mapeable.' }, { status: 409 });
            return NextResponse.json({ success: true, item: data });
        }

        if (body.action === 'approve_for_payroll') {
            const { data, error } = await supabaseAdmin
                .from('hr_rnc_deductions')
                .update({
                    status: 'approved_for_payroll',
                    approved_amount_cop: Math.round(body.approved_amount_cop),
                    reviewed_by: auth.userId!,
                    reviewed_at: nowIso,
                    review_notes: body.review_notes ?? null,
                })
                .eq('id', body.rnc_id)
                .in('status', ['pending_hr_review', 'postponed'])
                .not('collaborator_id', 'is', null)
                .select()
                .single();
            if (error || !data) return NextResponse.json({ success: false, error: error?.message || 'RNC no está pendiente de revisión.' }, { status: 409 });
            return NextResponse.json({ success: true, item: data });
        }

        if (body.action === 'postpone' || body.action === 'waive') {
            const { data, error } = await supabaseAdmin
                .from('hr_rnc_deductions')
                .update({
                    status: body.action === 'postpone' ? 'postponed' : 'waived',
                    reviewed_by: auth.userId!,
                    reviewed_at: nowIso,
                    review_notes: body.review_notes,
                })
                .eq('id', body.rnc_id)
                .in('status', ['pending_hr_review', 'postponed', 'approved_for_payroll'])
                .select()
                .single();
            if (error || !data) return NextResponse.json({ success: false, error: error?.message || 'RNC ya aplicado o inválido.' }, { status: 409 });
            return NextResponse.json({ success: true, item: data });
        }

        const { data: rncRow } = await supabaseAdmin
            .from('hr_rnc_deductions')
            .select('*')
            .eq('id', body.rnc_id)
            .in('status', ['pending_hr_review', 'postponed', 'approved_for_payroll'])
            .single();
        if (!rncRow || !rncRow.collaborator_id) {
            return NextResponse.json({ success: false, error: 'RNC debe tener colaborador mapeado y estar abierto.' }, { status: 422 });
        }

        const amount = Math.round(Number(rncRow.approved_amount_cop ?? rncRow.original_amount_cop));
        const schedule = buildLoanSchedule({
            principalCop: amount,
            interestRatePct: 0,
            interestBasis: 'none',
            installmentsCount: body.installments_count,
            firstPeriodStart: body.first_period_start,
        });

        const { data: loan, error: lErr } = await supabaseAdmin
            .from('hr_loans')
            .insert({
                collaborator_id: rncRow.collaborator_id,
                principal_cop: schedule.principalCop,
                interest_rate_pct: 0,
                interest_basis: 'none',
                installments_count: body.installments_count,
                total_payable_cop: schedule.totalPayableCop,
                remaining_balance_cop: schedule.totalPayableCop,
                disbursement_date: getBogotaDateString(),
                disbursement_method: 'cash_box',
                first_period_start: body.first_period_start,
                status: 'active',
                created_by: auth.userId!,
                approved_by: auth.userId!,
                approved_at: nowIso,
                notes: `Diferido desde RNC ${rncRow.id}`,
            })
            .select()
            .single();
        if (lErr || !loan) return NextResponse.json({ success: false, error: lErr?.message || 'Error creando préstamo.' }, { status: 500 });

        const { error: iErr } = await supabaseAdmin.from('hr_loan_installments').insert(
            schedule.installments.map((inst) => ({
                loan_id: loan.id,
                installment_number: inst.installmentNumber,
                scheduled_period_start: inst.scheduledPeriodStart,
                principal_part_cop: inst.principalPartCop,
                interest_part_cop: inst.interestPartCop,
                total_installment_cop: inst.totalInstallmentCop,
                status: 'pending',
            }))
        );
        if (iErr) {
            await supabaseAdmin.from('hr_loans').delete().eq('id', loan.id);
            return NextResponse.json({ success: false, error: iErr.message }, { status: 500 });
        }

        const { data: updatedRnc } = await supabaseAdmin
            .from('hr_rnc_deductions')
            .update({
                status: 'deferred_to_loan',
                converted_loan_id: loan.id,
                reviewed_by: auth.userId!,
                reviewed_at: nowIso,
                review_notes: body.review_notes ?? null,
            })
            .eq('id', body.rnc_id)
            .select()
            .single();

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'RNC_DEFER_TO_LOAN',
            module: 'PAYROLL',
            details: { rnc_id: body.rnc_id, loan_id: loan.id, amount_cop: amount, installments: body.installments_count },
        });

        return NextResponse.json({ success: true, item: updatedRnc, loan });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/rnc-deductions', { module: 'hr/rnc-deductions' });
    }
}
