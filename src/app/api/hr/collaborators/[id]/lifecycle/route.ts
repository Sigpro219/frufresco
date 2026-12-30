import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const LifecycleSchema = z.discriminatedUnion('action', [
    z.object({
        action: z.literal('phase1'),
        reason: z.string().trim().min(3, 'Indique el motivo de inicio de retiro.'),
    }),
    z.object({
        action: z.literal('phase2'),
        termination_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        termination_reason: z.string().trim().min(3),
        terminationCause: z
            .enum(['renuncia', 'justa_causa', 'sin_justa_causa', 'mutuo_acuerdo', 'fin_aprendizaje'])
            .optional(),
        settlementId: z.string().uuid().optional(),
        clearanceDocumentId: z.string().uuid().optional().nullable(),
        loanSettlementMode: z.enum(['settled_on_termination', 'cash_extraordinary']).optional(),
        rncSettlementMode: z.enum(['settled_on_termination', 'waived']).optional(),
    }),
    z.object({
        action: z.literal('rehire'),
        hire_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        contract_type: z.enum(['termino_indefinido', 'aprendizaje']),
        apprenticeship_stage: z.enum(['lectiva', 'practica']).optional().nullable(),
        base_salary: z.number().nonnegative(),
        reason: z.string().trim().min(3).optional(),
    }),
]);

export async function POST(
    req: Request,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const { id } = await context.params;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
            return NextResponse.json({ success: false, error: 'ID inválido' }, { status: 400 });
        }

        const body = await req.json();
        const parsed = LifecycleSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Payload inválido' },
                { status: 400 }
            );
        }

        const { data: collab, error: colErr } = await supabaseAdmin
            .from('collaborators')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (colErr || !collab) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado' }, { status: 404 });
        }

        const todayBogota = getBogotaDateString();
        const nowIso = new Date().toISOString();

        // Guarda Anti-Lockout P0 en phase1 / phase2 sobre perfiles admin/sys_admin
        if (parsed.data.action === 'phase1' || parsed.data.action === 'phase2') {
            const { data: linkedProfile } = await supabaseAdmin
                .from('profiles')
                .select('id, role, is_active')
                .eq('collaborator_id', id)
                .maybeSingle();

            if (linkedProfile) {
                const targetRole = String(linkedProfile.role || '').trim().toLowerCase();
                if (targetRole === 'admin' || targetRole === 'sys_admin') {
                    const isActorAdmin = auth.role === 'admin' || auth.role === 'sys_admin';
                    if (!isActorAdmin) {
                        return NextResponse.json(
                            {
                                success: false,
                                error: 'Bloqueo Anti-Lockout (403): admin.hr.manager no puede retirar a un Administrador del Sistema.',
                            },
                            { status: 403 }
                        );
                    }
                    if (linkedProfile.id === auth.userId) {
                        return NextResponse.json(
                            { success: false, error: 'Bloqueo Anti-Lockout: no puedes retirar tu propia cuenta administradora.' },
                            { status: 403 }
                        );
                    }
                    if (targetRole === 'sys_admin' && linkedProfile.is_active !== false) {
                        const { data: sysAdmins } = await supabaseAdmin
                            .from('profiles')
                            .select('id, is_active')
                            .eq('role', 'sys_admin');
                        const activeCount = (sysAdmins || []).filter((p: any) => p.is_active !== false).length;
                        if (activeCount <= 1) {
                            return NextResponse.json(
                                { success: false, error: 'Bloqueo Anti-Lockout: no se puede retirar al último sys_admin activo.' },
                                { status: 403 }
                            );
                        }
                    }
                }
            }
        }

        if (parsed.data.action === 'phase1') {
            if (collab.employment_status === 'retiro_en_proceso' || collab.employment_status === 'retirado') {
                return NextResponse.json(
                    { success: false, error: `Transición inválida desde estado '${collab.employment_status}'.` },
                    { status: 409 }
                );
            }

            // 1. Marcar retiro_en_proceso, bloquear tienda y biometría (dispara tr_sync_collaborator_active_status -> Realtime < 1s)
            const { error: updErr } = await supabaseAdmin
                .from('collaborators')
                .update({
                    employment_status: 'retiro_en_proceso',
                    store_payroll_enabled: false,
                    biometric_enabled: false,
                    photo_display_consent: false,
                })
                .eq('id', id);
            if (updErr) return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });

            // 2. Revocar plantillas biométricas, turnos vigentes y roles operacionales (tolerante a tablas de Ola 3 aún no creadas)
            await supabaseAdmin
                .from('hr_biometric_templates')
                .update({ is_active: false, revoked_at: nowIso })
                .eq('collaborator_id', id)
                .then(() => {}, () => {});

            await supabaseAdmin
                .from('hr_shift_assignments')
                .update({ effective_to: todayBogota })
                .eq('collaborator_id', id)
                .is('effective_to', null)
                .then(() => {}, () => {});

            const { data: activeOpRoles } = await supabaseAdmin
                .from('collaborator_operational_roles')
                .select('role_key, profile_id')
                .eq('collaborator_id', id)
                .is('revoked_at', null);

            await supabaseAdmin
                .from('collaborator_operational_roles')
                .update({ revoked_at: nowIso })
                .eq('collaborator_id', id)
                .is('revoked_at', null);

            if (activeOpRoles && activeOpRoles.length > 0) {
                const profileId = activeOpRoles[0].profile_id;
                const keysToStrip = new Set(activeOpRoles.map((r: any) => String(r.role_key)));
                const { data: prof } = await supabaseAdmin
                    .from('profiles')
                    .select('id, custom_permissions')
                    .eq('id', profileId)
                    .maybeSingle();
                if (prof && Array.isArray(prof.custom_permissions)) {
                    const cleaned = prof.custom_permissions.filter((tok: string) => {
                        const s = String(tok);
                        for (const k of keysToStrip) {
                            if (s === `+${k}` || s.startsWith(`+${k}#`) || s.startsWith(`+${k}@`)) return false;
                        }
                        return true;
                    });
                    await supabaseAdmin.from('profiles').update({ custom_permissions: cleaned }).eq('id', prof.id);
                }
            }

            // 3. Verificar si figura como conductor asignado en fleet_vehicles
            const { data: assignedVehicles } = await supabaseAdmin
                .from('fleet_vehicles')
                .select('id, plate')
                .eq('driver_id', id);

            await supabaseAdmin.from('hr_employment_history').insert({
                collaborator_id: id,
                event_type: 'termination_phase1',
                event_date: todayBogota,
                contract_type: collab.contract_type || null,
                base_salary_snapshot: Number(collab.base_salary) || 0,
                reason: parsed.data.reason,
                actor_id: auth.userId,
            });

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'HR_LIFECYCLE_PHASE1',
                module: 'HR',
                collaboratorId: auth.actorCollaboratorId || null,
                collaboratorName: auth.actorName || 'Staff FruFresco',
                details: {
                    target_collaborator_id: id,
                    reason: parsed.data.reason,
                    assigned_vehicles: (assignedVehicles || []).map((v: any) => v.plate),
                },
            });

            return NextResponse.json({
                success: true,
                employment_status: 'retiro_en_proceso',
                vehicleReassignmentWarning:
                    assignedVehicles && assignedVehicles.length > 0
                        ? `El colaborador tiene vehículo(s) asignado(s): ${assignedVehicles.map((v: any) => v.plate).join(', ')}. Reasignar en Flota.`
                        : null,
            });
        }

        if (parsed.data.action === 'phase2') {
            if (collab.employment_status !== 'retiro_en_proceso') {
                return NextResponse.json(
                    { success: false, error: 'Para ejecutar Fase 2 el colaborador debe estar en retiro_en_proceso.' },
                    { status: 409 }
                );
            }

            let settledByDoc = false;
            if (parsed.data.settlementId) {
                const { data: settlementRow } = await supabaseAdmin
                    .from('hr_settlements')
                    .select('id, collaborator_id, status')
                    .eq('id', parsed.data.settlementId)
                    .maybeSingle();

                if (!settlementRow || settlementRow.collaborator_id !== id || settlementRow.status !== 'closed') {
                    return NextResponse.json(
                        { success: false, error: 'settlementId inválido o no se encuentra cerrado (closed).' },
                        { status: 422 }
                    );
                }
                settledByDoc = true;
            }

            // Verificar saldos vivos en hr_loans y hr_rnc_deductions (tolerante si tablas de Ola 3 aún no existen)
            let outstandingLoansCop = 0;
            let activeLoans: any[] = [];
            const loansRes = await supabaseAdmin
                .from('hr_loans')
                .select('id, remaining_balance_cop')
                .eq('collaborator_id', id)
                .in('status', ['active', 'pending_approval']);

            if (!loansRes.error && loansRes.data) {
                activeLoans = loansRes.data;
                outstandingLoansCop = activeLoans.reduce((s, l) => s + Number(l.remaining_balance_cop || 0), 0);
            }

            let outstandingRncCop = 0;
            let pendingRnc: any[] = [];
            const rncRes = await supabaseAdmin
                .from('hr_rnc_deductions')
                .select('id, approved_amount_cop, original_amount_cop')
                .eq('collaborator_id', id)
                .eq('status', 'approved_for_payroll');

            if (!rncRes.error && rncRes.data) {
                pendingRnc = rncRes.data;
                outstandingRncCop = pendingRnc.reduce(
                    (s, r) => s + Number(r.approved_amount_cop ?? r.original_amount_cop ?? 0),
                    0
                );
            }

            if (!settledByDoc) {
                if (outstandingLoansCop > 0 && !parsed.data.loanSettlementMode) {
                    return NextResponse.json(
                        {
                            success: false,
                            error: `El colaborador tiene saldo vivo de préstamos ($${outstandingLoansCop.toLocaleString('es-CO')} COP). Indique loanSettlementMode o cierre primero la liquidación.`,
                        },
                        { status: 422 }
                    );
                }
                if (outstandingRncCop > 0 && !parsed.data.rncSettlementMode) {
                    return NextResponse.json(
                        {
                            success: false,
                            error: `El colaborador tiene cobros RNC pendientes ($${outstandingRncCop.toLocaleString('es-CO')} COP). Indique rncSettlementMode o cierre primero la liquidación.`,
                        },
                        { status: 422 }
                    );
                }

                if (activeLoans.length > 0 && parsed.data.loanSettlementMode === 'settled_on_termination') {
                    const loanIds = activeLoans.map((l) => l.id);
                    const { data: pendingInsts } = await supabaseAdmin
                        .from('hr_loan_installments')
                        .select('id, total_installment_cop')
                        .in('loan_id', loanIds)
                        .eq('status', 'pending');
                    for (const inst of pendingInsts || []) {
                        await supabaseAdmin
                            .from('hr_loan_installments')
                            .update({
                                status: 'paid',
                                paid_amount_cop: Math.round(Number(inst.total_installment_cop) || 0),
                                payment_channel: 'termination_settlement',
                                paid_at: nowIso,
                            })
                            .eq('id', inst.id);
                    }
                    await supabaseAdmin
                        .from('hr_loans')
                        .update({ status: 'settled_on_termination', remaining_balance_cop: 0 })
                        .in('id', loanIds);
                }
                if (pendingRnc.length > 0 && parsed.data.rncSettlementMode) {
                    const rncIds = pendingRnc.map((r) => r.id);
                    await supabaseAdmin
                        .from('hr_rnc_deductions')
                        .update({
                            status: parsed.data.rncSettlementMode === 'waived' ? 'waived' : 'applied',
                            review_notes: `Resuelto en Retiro Fase 2 (${parsed.data.rncSettlementMode})`,
                        })
                        .in('id', rncIds);
                }
            }

            const { error: updErr } = await supabaseAdmin
                .from('collaborators')
                .update({
                    employment_status: 'retirado',
                    is_active: false,
                    store_payroll_enabled: false,
                    biometric_enabled: false,
                    photo_display_consent: false,
                    termination_date: parsed.data.termination_date,
                    termination_reason: parsed.data.termination_reason,
                })
                .eq('id', id);

            if (updErr) return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });

            let outstandingStoreCop = 0;
            const monthStartDate = `${todayBogota.slice(0, 7)}-01`;
            const [segRes, webMovRes] = await Promise.all([
                supabaseAdmin
                    .from('hr_segundas_sales')
                    .select('total_cop')
                    .eq('collaborator_id', id)
                    .is('voided_at', null)
                    .gte('sale_date', monthStartDate),
                supabaseAdmin
                    .from('inventory_movements')
                    .select('payroll_amount_cop, notes')
                    .eq('reference_type', 'employee_sale')
                    .eq('collaborator_id', id)
                    .gte('created_at', `${monthStartDate}T05:00:00.000Z`),
            ]);
            if (!segRes.error && segRes.data) {
                outstandingStoreCop += segRes.data.reduce((s: number, r: any) => s + Number(r.total_cop || 0), 0);
            }
            if (!webMovRes.error && webMovRes.data) {
                for (const m of webMovRes.data as any[]) {
                    if (String(m.notes || '').startsWith('[SIMULACIÓN]')) continue;
                    const amt = Number(m.payroll_amount_cop);
                    if (Number.isFinite(amt) && amt > 0) outstandingStoreCop += Math.round(amt);
                }
            }

            await supabaseAdmin.from('hr_employment_history').insert({
                collaborator_id: id,
                event_type: 'termination_phase2',
                event_date: parsed.data.termination_date,
                contract_type: collab.contract_type || null,
                base_salary_snapshot: Number(collab.base_salary) || 0,
                reason: parsed.data.termination_reason,
                clearance_document_id: parsed.data.clearanceDocumentId || null,
                outstanding_loans_cop: outstandingLoansCop,
                outstanding_store_cop: outstandingStoreCop,
                outstanding_rnc_cop: outstandingRncCop,
                actor_id: auth.userId,
            });

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'HR_LIFECYCLE_PHASE2',
                module: 'HR',
                collaboratorId: auth.actorCollaboratorId || null,
                collaboratorName: auth.actorName || 'Staff FruFresco',
                details: {
                    target_collaborator_id: id,
                    termination_date: parsed.data.termination_date,
                    termination_reason: parsed.data.termination_reason,
                    settlement_id: parsed.data.settlementId || null,
                },
            });

            return NextResponse.json({ success: true, employment_status: 'retirado' });
        }

        // action === 'rehire'
        if (collab.employment_status !== 'retirado') {
            return NextResponse.json(
                { success: false, error: 'Solo se puede reingresar a un colaborador en estado retirado.' },
                { status: 409 }
            );
        }

        // Verificar que no exista saldo previo de vacaciones sin liquidar (SPEC §8 rehire)
        const vacLedgerRes = await supabaseAdmin
            .from('hr_vacation_ledger')
            .select('id, entry_type, direction, business_days, status')
            .eq('collaborator_id', id);
        if (!vacLedgerRes.error && vacLedgerRes.data) {
            const activeVac = vacLedgerRes.data.filter((v: any) => v.status !== 'voided' && v.status !== 'rejected');
            const credits = activeVac
                .filter((v: any) => v.direction === 'credit' && (v.status === 'approved' || v.status === 'applied'))
                .reduce((a: number, v: any) => a + Number(v.business_days || 0), 0);
            const debits = activeVac
                .filter((v: any) => v.direction === 'debit' && (v.status === 'approved' || v.status === 'applied'))
                .reduce((a: number, v: any) => a + Number(v.business_days || 0), 0);
            const hasTerminationPayout = activeVac.some((v: any) => v.entry_type === 'termination_payout');
            if (credits - debits > 0.01 && !hasTerminationPayout) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `El colaborador conserva saldo de vacaciones sin liquidar (${(credits - debits).toFixed(2)} días). Cierra primero la liquidación definitiva antes de reingresar.`,
                    },
                    { status: 422 }
                );
            }
            const oldOpenIds = activeVac
                .filter((v: any) => v.entry_type === 'opening_balance')
                .map((v: any) => v.id);
            if (oldOpenIds.length > 0) {
                await supabaseAdmin
                    .from('hr_vacation_ledger')
                    .update({
                        status: 'voided',
                        void_reason: 'Cerrado automáticamente por reingreso',
                        voided_at: nowIso,
                        voided_by: auth.userId,
                    })
                    .in('id', oldOpenIds);
            }
        }

        // Invalidar documentos de contrato/consentimiento/retiro previos y limpiar permisos delegados residuales
        await supabaseAdmin
            .from('hr_documents')
            .update({ is_current: false })
            .eq('collaborator_id', id)
            .in('doc_type', ['signed_contract', 'biometric_consent_1581', 'termination_clearance', 'final_settlement'])
            .eq('is_current', true);

        const { data: rehireProf } = await supabaseAdmin
            .from('profiles')
            .select('id, custom_permissions')
            .eq('collaborator_id', id)
            .maybeSingle();
        if (rehireProf && Array.isArray(rehireProf.custom_permissions) && rehireProf.custom_permissions.length > 0) {
            await supabaseAdmin
                .from('profiles')
                .update({ custom_permissions: [] })
                .eq('id', rehireProf.id);
        }

        const { error: rehireErr } = await supabaseAdmin
            .from('collaborators')
            .update({
                employment_status: 'active',
                is_active: true,
                termination_date: null,
                termination_reason: null,
                biometric_enabled: false,
                photo_path: null,
                photo_display_consent: false,
                store_payroll_enabled: true,
                vacation_opening_balance_days: 0,
                hire_date: parsed.data.hire_date,
                contract_type: parsed.data.contract_type,
                apprenticeship_stage: parsed.data.contract_type === 'aprendizaje' ? (parsed.data.apprenticeship_stage || 'lectiva') : null,
                base_salary: parsed.data.base_salary,
            })
            .eq('id', id);

        if (rehireErr) return NextResponse.json({ success: false, error: rehireErr.message }, { status: 500 });

        await supabaseAdmin.storage
            .from('hr-biometrics-evidence')
            .remove([`portraits/${id}.webp`])
            .catch(() => {});

        await supabaseAdmin.from('hr_employment_history').insert({
            collaborator_id: id,
            event_type: 'rehire',
            event_date: parsed.data.hire_date,
            contract_type: parsed.data.contract_type,
            base_salary_snapshot: parsed.data.base_salary,
            reason: parsed.data.reason || 'Reingreso autorizado',
            actor_id: auth.userId,
        });

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_LIFECYCLE_REHIRE',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                target_collaborator_id: id,
                hire_date: parsed.data.hire_date,
                contract_type: parsed.data.contract_type,
                base_salary: parsed.data.base_salary,
            },
        });

        return NextResponse.json({ success: true, employment_status: 'active' });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/collaborators/[id]/lifecycle', {
            module: 'hr/collaborators/[id]/lifecycle',
        });
    }
}
