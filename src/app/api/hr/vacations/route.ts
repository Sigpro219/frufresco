import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { getBogotaDateString } from '@/lib/dateUtils';
import {
    calculateVacationBalance,
    countVacationBusinessAndCalendarDays,
    splitVacationByFortnights,
} from '@/lib/hr/settlementEngine';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const PostVacationSchema = z.discriminatedUnion('action', [
    z.object({
        action: z.literal('request_taken'),
        collaborator_id: z.string().uuid(),
        start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        business_days: z.number().positive().optional(),
        notes: z.string().max(500).optional(),
    }),
    z.object({
        action: z.literal('request_compensated'),
        collaborator_id: z.string().uuid(),
        business_days: z.number().positive().max(120),
        notes: z.string().max(500).optional(),
    }),
    z.object({
        action: z.literal('adjust'),
        collaborator_id: z.string().uuid(),
        direction: z.enum(['credit', 'debit']),
        business_days: z.number().positive().max(365),
        notes: z.string().trim().min(3).max(500),
    }),
]);

const PatchVacationSchema = z.discriminatedUnion('action', [
    z.object({
        action: z.literal('approve'),
        ledger_id: z.string().uuid(),
        reason: z.string().max(400).optional(),
    }),
    z.object({
        action: z.literal('reject'),
        ledger_id: z.string().uuid(),
        reason: z.string().max(400).optional(),
    }),
    z.object({
        action: z.literal('void'),
        ledger_id: z.string().uuid(),
        reason: z.string().trim().min(3, 'Indica el motivo de anulación.').max(400),
    }),
]);

async function loadVacationContext(supabaseAdmin: ReturnType<typeof createAdminClient>, collaboratorId?: string) {
    let collabQ = supabaseAdmin
        .from('collaborators')
        .select('id, contact_name, document_id, document_type, base_salary, hire_date, contract_type, employment_status, cost_center')
        .order('contact_name', { ascending: true });
    if (collaboratorId) collabQ = collabQ.eq('id', collaboratorId);

    let ledgerQ = supabaseAdmin
        .from('hr_vacation_ledger')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(collaboratorId ? 200 : 1000);
    if (collaboratorId) ledgerQ = ledgerQ.eq('collaborator_id', collaboratorId);

    let novQ = supabaseAdmin
        .from('hr_novelties')
        .select('collaborator_id, novelty_type, start_date, end_date, days, status')
        .in('novelty_type', ['unpaid_leave', 'unjustified_absence'])
        .in('status', ['approved', 'applied']);
    if (collaboratorId) novQ = novQ.eq('collaborator_id', collaboratorId);

    const [collabsRes, ledgerRes, holidaysRes, cutoverRes, novRes] = await Promise.all([
        collabQ,
        ledgerQ,
        supabaseAdmin.from('hr_colombia_holidays').select('holiday_date, name').order('holiday_date', { ascending: true }),
        supabaseAdmin.from('app_settings').select('value').eq('key', 'hr_payroll_cutover_date').maybeSingle(),
        novQ,
    ]);

    return {
        collabs: collabsRes.data || [],
        entries: ledgerRes.data || [],
        holidays: holidaysRes.data || [],
        holidaySet: new Set((holidaysRes.data || []).map((h: any) => String(h.holiday_date))),
        cutoverDate: String(cutoverRes.data?.value || '') || null,
        unpaidNovelties: novRes.data || [],
        error: ledgerRes.error,
    };
}

function computeBalanceForCollab(
    collab: any,
    entries: any[],
    unpaidNovelties: any[],
    cutoverDate: string | null,
    asOfDate: string
) {
    const cEntries = entries.filter((e: any) => e.collaborator_id === collab.id);
    const hasOpening = cEntries.some(
        (e: any) => e.entry_type === 'opening_balance' && e.status !== 'voided' && e.status !== 'rejected'
    );
    const anchor = hasOpening && cutoverDate && (!collab.hire_date || collab.hire_date <= cutoverDate)
        ? cutoverDate
        : (collab.hire_date || cutoverDate || asOfDate);

    const art53Days = unpaidNovelties
        .filter((n: any) => n.collaborator_id === collab.id && String(n.end_date) >= anchor)
        .reduce((acc: number, n: any) => acc + Math.max(0, Number(n.days) || 0), 0);

    return calculateVacationBalance({
        contractType: collab.contract_type,
        hireDate: collab.hire_date,
        cutoverDate,
        asOfDate,
        art53UnpaidDaysSinceAnchor: art53Days,
        entries: cEntries,
    });
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { searchParams } = new URL(req.url);
        const collaboratorId = searchParams.get('collaboratorId') || undefined;
        const asOfDate = getBogotaDateString();

        const ctx = await loadVacationContext(supabaseAdmin, collaboratorId);
        if (ctx.error) {
            const isMissingTable = ctx.error.code === '42P01' || /does not exist|schema cache/i.test(String(ctx.error.message || ''));
            if (isMissingTable) {
                return NextResponse.json({ success: true, balances: [], entries: [], holidays: ctx.holidays, migrationPending: true, error: ctx.error.message });
            }
            return NextResponse.json({ success: false, error: ctx.error.message }, { status: 500 });
        }

        const collabById = new Map<string, any>();
        ctx.collabs.forEach((c: any) => collabById.set(c.id, c));

        const hideSalary = auth.hrRole === 'assistant';
        const balances = ctx.collabs
            .filter((c: any) => collaboratorId || c.employment_status !== 'retirado')
            .map((c: any) => ({
                collaborator_id: c.id,
                contact_name: c.contact_name,
                document_id: c.document_id,
                document_type: c.document_type,
                contract_type: c.contract_type,
                base_salary: hideSalary ? null : (Number(c.base_salary) || 0),
                hire_date: c.hire_date,
                employment_status: c.employment_status,
                ...computeBalanceForCollab(c, ctx.entries, ctx.unpaidNovelties, ctx.cutoverDate, asOfDate),
            }));

        const enrichedEntries = ctx.entries.map((e: any) => {
            const c = collabById.get(e.collaborator_id);
            return {
                ...e,
                collaborator_name: c?.contact_name || e.collaborator_id,
                document_id: c?.document_id || null,
                document_type: c?.document_type || 'CC',
                base_salary: hideSalary ? null : (Number(c?.base_salary) || 0),
            };
        });

        return NextResponse.json({
            success: true,
            asOfDate,
            cutoverDate: ctx.cutoverDate,
            balances,
            entries: enrichedEntries,
            holidays: ctx.holidays,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/vacations', { module: 'hr/vacations' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const parsed = PostVacationSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;
        const requiredLevel = body.action === 'request_taken' ? 'operate' : 'manage_payroll';
        const auth = await verifyHrPermission(req, supabaseAdmin, requiredLevel);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const asOfDate = getBogotaDateString();
        const ctx = await loadVacationContext(supabaseAdmin, body.collaborator_id);
        const collab = ctx.collabs[0];
        if (!collab) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado.' }, { status: 404 });
        }
        if (collab.contract_type === 'aprendizaje' && body.action !== 'adjust') {
            return NextResponse.json(
                { success: false, error: 'Los aprendices SENA no causan vacaciones CST.' },
                { status: 422 }
            );
        }

        const balance = computeBalanceForCollab(collab, ctx.entries, ctx.unpaidNovelties, ctx.cutoverDate, asOfDate);
        const baseSalary = Number(collab.base_salary) || 0;

        let insertPayload: Record<string, any>;
        if (body.action === 'request_taken') {
            if (body.end_date < body.start_date) {
                return NextResponse.json({ success: false, error: 'end_date no puede ser anterior a start_date.' }, { status: 400 });
            }
            // Siempre calcular días hábiles en servidor para impedir bypass de saldo desde cliente
            const counted = countVacationBusinessAndCalendarDays(body.start_date, body.end_date, ctx.holidaySet);
            const businessDays = counted.businessDays;
            if (businessDays <= 0) {
                return NextResponse.json({ success: false, error: 'El rango seleccionado no contiene días hábiles.' }, { status: 422 });
            }
            if (businessDays > balance.availableForRequestDays) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `Saldo insuficiente: solicitas ${businessDays} días hábiles y solo hay ${balance.availableForRequestDays} disponibles.`,
                    },
                    { status: 422 }
                );
            }
            // Art. 192 CST: sin auxilio de transporte
            const amountCop = Math.round((baseSalary / 30) * counted.calendarDays);
            insertPayload = {
                collaborator_id: body.collaborator_id,
                entry_type: 'taken',
                direction: 'debit',
                start_date: body.start_date,
                end_date: body.end_date,
                business_days: businessDays,
                calendar_days: counted.calendarDays,
                amount_cop: amountCop,
                status: 'pending',
                notes: body.notes?.trim() || null,
                created_by: auth.userId!,
            };
        } else if (body.action === 'request_compensated') {
            const maxAllowed = Math.floor(Math.max(0, balance.availableForRequestDays) / 2);
            if (body.business_days > maxAllowed) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `Art. 189 CST: máximo compensable 50% del saldo disponible (${maxAllowed} días hábiles). Solicitaste ${body.business_days}.`,
                    },
                    { status: 422 }
                );
            }
            const amountCop = Math.round((baseSalary / 30) * body.business_days);
            insertPayload = {
                collaborator_id: body.collaborator_id,
                entry_type: 'compensated',
                direction: 'debit',
                start_date: null,
                end_date: null,
                business_days: body.business_days,
                calendar_days: null,
                amount_cop: amountCop,
                status: 'pending',
                notes: body.notes?.trim() || 'Compensación en dinero Art. 189 CST',
                created_by: auth.userId!,
            };
        } else {
            insertPayload = {
                collaborator_id: body.collaborator_id,
                entry_type: 'adjustment',
                direction: body.direction,
                start_date: null,
                end_date: null,
                business_days: body.business_days,
                calendar_days: null,
                amount_cop: 0,
                status: 'approved',
                notes: body.notes,
                created_by: auth.userId!,
                approved_by: auth.userId!,
                approved_at: new Date().toISOString(),
            };
        }

        const { data: created, error: insErr } = await supabaseAdmin
            .from('hr_vacation_ledger')
            .insert(insertPayload)
            .select()
            .single();

        if (insErr) {
            return NextResponse.json({ success: false, error: insErr.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: `HR_VACATION_${body.action.toUpperCase()}`,
            module: 'PAYROLL',
            details: {
                ledger_id: created.id,
                target_collaborator_id: body.collaborator_id,
                business_days: created.business_days,
                amount_cop: created.amount_cop,
            },
        });

        return NextResponse.json({ success: true, entry: created });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/vacations', { module: 'hr/vacations' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const parsed = PatchVacationSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;
        const nowIso = new Date().toISOString();

        const { data: entry } = await supabaseAdmin
            .from('hr_vacation_ledger')
            .select('*')
            .eq('id', body.ledger_id)
            .maybeSingle();

        if (!entry) {
            return NextResponse.json({ success: false, error: 'Registro de vacaciones no encontrado.' }, { status: 404 });
        }

        if (body.action === 'reject') {
            if (entry.status !== 'pending') {
                return NextResponse.json({ success: false, error: 'Solo se puede rechazar una solicitud pendiente.' }, { status: 409 });
            }
            const { data: updated, error } = await supabaseAdmin
                .from('hr_vacation_ledger')
                .update({
                    status: 'rejected',
                    notes: body.reason ? `${entry.notes ? `${entry.notes} | ` : ''}Rechazado: ${body.reason}` : entry.notes,
                    approved_by: auth.userId!,
                    approved_at: nowIso,
                })
                .eq('id', entry.id)
                .eq('status', 'pending')
                .select()
                .maybeSingle();
            if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
            if (!updated) return NextResponse.json({ success: false, error: 'La solicitud ya fue procesada.' }, { status: 409 });

            await insertAuditLogSafe(supabaseAdmin, {
                collaboratorId: auth.actorCollaboratorId,
                collaboratorName: auth.actorName || auth.actorEmail || 'RH',
                action: 'HR_VACATION_REJECT',
                module: 'PAYROLL',
                details: { ledger_id: entry.id, reason: body.reason || null },
            });
            return NextResponse.json({ success: true, entry: updated });
        }

        if (body.action === 'void') {
            if (entry.status === 'voided' || entry.status === 'applied') {
                return NextResponse.json(
                    { success: false, error: 'No se puede anular un registro ya aplicado en nómina/liquidación o previamente anulado.' },
                    { status: 409 }
                );
            }
            // P0 Guard: impedir anular disfrute si alguna novedad ligada ya fue aplicada en quincena cerrada
            if (entry.entry_type === 'taken') {
                const { data: taggedNovs } = await supabaseAdmin
                    .from('hr_novelties')
                    .select('id, status')
                    .eq('collaborator_id', entry.collaborator_id)
                    .eq('novelty_type', 'vacation')
                    .ilike('notes', `%[vac_ledger:${entry.id}]%`);
                let linkedApplied = (taggedNovs || []).some((n: any) => n.status === 'applied');
                if (!linkedApplied && entry.novelty_id) {
                    const { data: primaryNov } = await supabaseAdmin
                        .from('hr_novelties')
                        .select('id, status')
                        .eq('id', entry.novelty_id)
                        .maybeSingle();
                    if (primaryNov?.status === 'applied') linkedApplied = true;
                }
                if (linkedApplied) {
                    return NextResponse.json(
                        {
                            success: false,
                            error: 'No se puede anular este disfrute: ya tiene novedades aplicadas en una quincena cerrada. Reabre el periodo primero.',
                        },
                        { status: 409 }
                    );
                }
            }

            const { data: updated, error } = await supabaseAdmin
                .from('hr_vacation_ledger')
                .update({
                    status: 'voided',
                    void_reason: body.reason,
                    voided_at: nowIso,
                    voided_by: auth.userId!,
                })
                .eq('id', entry.id)
                .in('status', ['pending', 'approved', 'rejected'])
                .select()
                .maybeSingle();
            if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
            if (!updated) return NextResponse.json({ success: false, error: 'El registro ya fue aplicado o anulado.' }, { status: 409 });

            if (entry.entry_type === 'taken') {
                if (entry.novelty_id) {
                    await supabaseAdmin
                        .from('hr_novelties')
                        .update({ status: 'rejected' })
                        .eq('id', entry.novelty_id)
                        .eq('status', 'approved');
                }
                await supabaseAdmin
                    .from('hr_novelties')
                    .update({ status: 'rejected' })
                    .eq('collaborator_id', entry.collaborator_id)
                    .eq('novelty_type', 'vacation')
                    .eq('status', 'approved')
                    .ilike('notes', `%[vac_ledger:${entry.id}]%`);
            }

            await insertAuditLogSafe(supabaseAdmin, {
                collaboratorId: auth.actorCollaboratorId,
                collaboratorName: auth.actorName || auth.actorEmail || 'RH',
                action: 'HR_VACATION_VOID',
                module: 'PAYROLL',
                details: { ledger_id: entry.id, reason: body.reason },
            });
            return NextResponse.json({ success: true, entry: updated });
        }

        // action === 'approve'
        if (entry.status !== 'pending') {
            return NextResponse.json({ success: false, error: 'Solo se puede aprobar una solicitud pendiente.' }, { status: 409 });
        }

        const asOfDate = getBogotaDateString();
        const ctx = await loadVacationContext(supabaseAdmin, entry.collaborator_id);
        const collab = ctx.collabs[0];
        if (!collab) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado.' }, { status: 404 });
        }
        const entriesWithoutCurrent = ctx.entries.filter((e: any) => e.id !== entry.id);
        const balance = computeBalanceForCollab(collab, entriesWithoutCurrent, ctx.unpaidNovelties, ctx.cutoverDate, asOfDate);

        if (entry.entry_type === 'compensated') {
            const maxAllowed = Math.floor(Math.max(0, balance.availableForRequestDays) / 2);
            if (Number(entry.business_days) > maxAllowed) {
                return NextResponse.json(
                    { success: false, error: `Art. 189 CST: saldo insuficiente para compensar ${entry.business_days} días (máximo ${maxAllowed}).` },
                    { status: 422 }
                );
            }
        } else if (entry.entry_type === 'taken' && Number(entry.business_days) > balance.availableForRequestDays) {
            return NextResponse.json(
                { success: false, error: `Saldo insuficiente: disponibles ${balance.availableForRequestDays} días hábiles.` },
                { status: 422 }
            );
        }

        // Bloqueo optimista ANTES de crear novedades para evitar duplicados/huérfanos en doble clic
        const { data: locked, error: lockErr } = await supabaseAdmin
            .from('hr_vacation_ledger')
            .update({
                status: 'approved',
                approved_by: auth.userId!,
                approved_at: nowIso,
            })
            .eq('id', entry.id)
            .eq('status', 'pending')
            .select()
            .maybeSingle();

        if (lockErr) return NextResponse.json({ success: false, error: lockErr.message }, { status: 500 });
        if (!locked) return NextResponse.json({ success: false, error: 'La solicitud ya fue procesada concurrentemente.' }, { status: 409 });

        let firstNoveltyId: string | null = entry.novelty_id || null;
        const createdNoveltyIds: string[] = [];
        if (entry.entry_type === 'taken' && entry.start_date && entry.end_date) {
            const baseSalary = Number(collab.base_salary) || 0;
            const segments = splitVacationByFortnights(entry.start_date, entry.end_date);
            for (const seg of segments) {
                const segAmount = Math.round((baseSalary / 30) * seg.calendarDays);
                const { data: nov, error: novErr } = await supabaseAdmin
                    .from('hr_novelties')
                    .insert({
                        collaborator_id: entry.collaborator_id,
                        novelty_type: 'vacation',
                        start_date: seg.startDate,
                        end_date: seg.endDate,
                        days: seg.calendarDays,
                        amount_cop: segAmount,
                        status: 'approved',
                        notes: `Vacaciones disfrutadas [vac_ledger:${entry.id}]`,
                        created_by: auth.userId!,
                        approved_by: auth.userId!,
                    })
                    .select('id')
                    .single();
                if (novErr || !nov?.id) {
                    if (createdNoveltyIds.length > 0) {
                        await supabaseAdmin.from('hr_novelties').delete().in('id', createdNoveltyIds);
                    }
                    await supabaseAdmin
                        .from('hr_vacation_ledger')
                        .update({ status: 'pending', approved_by: null, approved_at: null })
                        .eq('id', entry.id);
                    return NextResponse.json({ success: false, error: novErr?.message || 'Error creando novedades de vacaciones.' }, { status: 500 });
                }
                createdNoveltyIds.push(nov.id);
                if (!firstNoveltyId) firstNoveltyId = nov.id;
            }
        }

        let updated = locked;
        if (firstNoveltyId && firstNoveltyId !== locked.novelty_id) {
            const { data: linked } = await supabaseAdmin
                .from('hr_vacation_ledger')
                .update({ novelty_id: firstNoveltyId })
                .eq('id', entry.id)
                .select()
                .single();
            if (linked) updated = linked;
        }

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'HR_VACATION_APPROVE',
            module: 'PAYROLL',
            details: { ledger_id: entry.id, novelty_id: firstNoveltyId, novelty_count: createdNoveltyIds.length, entry_type: entry.entry_type },
        });

        return NextResponse.json({ success: true, entry: updated });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/vacations', { module: 'hr/vacations' });
    }
}
