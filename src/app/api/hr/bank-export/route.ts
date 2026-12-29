import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import {
    generateBankDispersionFile,
    generateCesantiasFundsWorkbook,
    validateBankExportReadiness,
    validateCesantiasFundsReadiness,
    type BankExportFormat,
    type BankPayeeRecord,
    type CesantiasFundPayeeRecord,
} from '@/lib/hr/bankDispersionExport';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        // Exclusivo admin | sys_admin | admin.hr.manager | admin.hr.auditor (excluye assistant)
        const auth = await verifyHrPermission(req, supabaseAdmin, 'payroll_read_sensitive');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const { searchParams } = new URL(req.url);
        const periodId = searchParams.get('periodId');
        const settlementId = searchParams.get('settlementId');
        const settlementBatchKey = searchParams.get('settlementBatchKey');
        const bank = (searchParams.get('bank') || 'bancolombia_pab') as BankExportFormat | 'cesantias_funds';

        if (!['bancolombia_pab', 'davivienda', 'bogota', 'excel', 'cesantias_funds'].includes(bank)) {
            return NextResponse.json({ success: false, error: 'Formato bancario no soportado.' }, { status: 400 });
        }
        if (!periodId && !settlementId && !settlementBatchKey) {
            return NextResponse.json(
                { success: false, error: 'Debes indicar periodId, settlementId o settlementBatchKey.' },
                { status: 400 }
            );
        }

        const [{ data: collabs }, { data: settingsRows }, { data: ssEntities }] = await Promise.all([
            supabaseAdmin
                .from('collaborators')
                .select('id, contact_name, document_type, document_id, bank_name, bank_account_type, bank_account, cesantias_fund'),
            supabaseAdmin
                .from('app_settings')
                .select('key, value')
                .in('key', [
                    'hr_payroll_company_nit',
                    'hr_payroll_company_name',
                    'hr_payroll_payer_bank',
                    'hr_payroll_payer_account',
                    'hr_payroll_payer_account_type',
                    'hr_payroll_payer_bancolombia_agreement',
                    'hr_payroll_payer_davivienda_agreement',
                    'hr_payroll_payer_bogota_agreement',
                ]),
            supabaseAdmin
                .from('hr_social_security_entities')
                .select('entity_type, name, nit, pila_code')
                .eq('is_active', true),
        ]);

        const cMap = new Map<string, any>();
        (collabs || []).forEach((c: any) => cMap.set(c.id, c));
        const cfg = new Map<string, string>();
        (settingsRows || []).forEach((r: any) => cfg.set(r.key, String(r.value || '')));

        let rowsSource: Array<{ collaborator_id: string; collaborator_name: string; document_id?: string | null; amount_cop: number; settlement_type?: string }> = [];
        let auditRef: Record<string, any> = { bank };

        if (settlementId || settlementBatchKey) {
            let settlements: any[] = [];
            if (settlementId) {
                const { data: st } = await supabaseAdmin
                    .from('hr_settlements')
                    .select('*')
                    .eq('id', settlementId)
                    .maybeSingle();
                if (!st || st.status !== 'closed') {
                    return NextResponse.json(
                        { success: false, error: 'Solo se puede generar dispersión de liquidaciones cerradas (status = closed).' },
                        { status: 422 }
                    );
                }
                settlements = [st];
                auditRef = { settlement_id: settlementId, bank };
            } else if (settlementBatchKey) {
                const { data: batch } = await supabaseAdmin
                    .from('hr_payroll_wo_batches')
                    .select('id')
                    .eq('settlement_batch_key', settlementBatchKey)
                    .neq('status', 'superseded')
                    .maybeSingle();
                if (!batch) {
                    return NextResponse.json({ success: false, error: 'Lote de liquidaciones no encontrado.' }, { status: 404 });
                }
                const { data: sts } = await supabaseAdmin
                    .from('hr_settlements')
                    .select('*')
                    .eq('wo_batch_id', batch.id)
                    .eq('status', 'closed');
                settlements = sts || [];
                auditRef = { settlement_batch_key: settlementBatchKey, bank };
            }

            if (settlements.length === 0) {
                return NextResponse.json({ success: false, error: 'Sin liquidaciones cerradas para dispersar.' }, { status: 422 });
            }

            rowsSource = settlements.map((s: any) => {
                const c = cMap.get(s.collaborator_id) || {};
                return {
                    collaborator_id: s.collaborator_id,
                    collaborator_name: c.contact_name || s.collaborator_id,
                    document_id: c.document_id || null,
                    amount_cop: Math.round(Number(s.net_payable_cop) || 0),
                    settlement_type: s.settlement_type,
                };
            });

            if (bank === 'cesantias_funds') {
                const nonCesantias = settlements.some((s: any) => s.settlement_type !== 'cesantias_annual');
                if (nonCesantias) {
                    return NextResponse.json(
                        { success: false, error: 'El formato cesantias_funds solo aplica para liquidaciones de tipo cesantias_annual.' },
                        { status: 422 }
                    );
                }
                const cesEntities = (ssEntities || []).filter((e: any) => e.entity_type === 'cesantias');
                const records: CesantiasFundPayeeRecord[] = rowsSource.map((r) => {
                    const c = cMap.get(r.collaborator_id) || {};
                    const fundName = String(c.cesantias_fund || '').trim();
                    const ent = cesEntities.find((e: any) => String(e.name).toLowerCase() === fundName.toLowerCase());
                    return {
                        collaboratorId: r.collaborator_id,
                        collaboratorName: r.collaborator_name,
                        documentType: c.document_type || 'CC',
                        documentId: String(c.document_id || r.document_id || ''),
                        fundName,
                        fundNit: String(ent?.nit || ''),
                        fundPilaCode: String(ent?.pila_code || ''),
                        amountCop: r.amount_cop,
                    };
                });

                const cesErrors = validateCesantiasFundsReadiness(records);
                if (cesErrors.length > 0) {
                    return NextResponse.json(
                        { success: false, error: 'Datos de Fondos de Cesantías incompletos.', details: cesErrors },
                        { status: 422 }
                    );
                }
                const cesFile = generateCesantiasFundsWorkbook(records);
                await insertAuditLogSafe(supabaseAdmin, {
                    collaboratorId: auth.actorCollaboratorId,
                    collaboratorName: auth.actorName || auth.actorEmail || 'RH',
                    action: 'CESANTIAS_FUNDS_EXPORT',
                    module: 'PAYROLL',
                    details: { ...auditRef, count: cesFile.count, total_cop: cesFile.totalCop },
                });
                return new NextResponse(new Uint8Array(cesFile.data), {
                    status: 200,
                    headers: {
                        'Content-Type': cesFile.contentType,
                        'Content-Disposition': `attachment; filename="${cesFile.filename}"`,
                    },
                });
            }
        } else {
            if (bank === 'cesantias_funds') {
                return NextResponse.json(
                    { success: false, error: 'cesantias_funds requiere settlementId o settlementBatchKey de cesantias_annual.' },
                    { status: 400 }
                );
            }
            const { data: period } = await supabaseAdmin
                .from('payroll_periods')
                .select('*')
                .eq('id', periodId!)
                .maybeSingle();

            if (!period || period.status !== 'closed') {
                return NextResponse.json(
                    { success: false, error: 'Solo se puede generar dispersión bancaria de periodos cerrados (status = closed).' },
                    { status: 422 }
                );
            }
            const { data: slips } = await supabaseAdmin
                .from('payroll_payslips')
                .select('collaborator_id, collaborator_name, document_id, net_pay')
                .eq('period_id', periodId!)
                .order('collaborator_name', { ascending: true });

            rowsSource = (slips || []).map((s: any) => ({
                collaborator_id: s.collaborator_id,
                collaborator_name: s.collaborator_name,
                document_id: s.document_id,
                amount_cop: Math.round(Number(s.net_pay) || 0),
            }));
            auditRef = { period_id: periodId, bank };
        }

        const payees: BankPayeeRecord[] = rowsSource.map((s) => {
            const c = cMap.get(s.collaborator_id) || {};
            return {
                collaboratorId: s.collaborator_id,
                name: s.collaborator_name,
                documentType: c.document_type || 'CC',
                documentId: String(c.document_id || s.document_id || ''),
                bankName: String(c.bank_name || ''),
                accountType: String(c.bank_account_type || ''),
                accountNumber: String(c.bank_account || ''),
                amountCop: s.amount_cop,
            };
        });

        const payer = {
            companyNit: cfg.get('hr_payroll_company_nit') || '901393217-5',
            companyName: cfg.get('hr_payroll_company_name') || 'INVESTMENTS CORTES SAS',
            payerBank: cfg.get('hr_payroll_payer_bank') || 'bancolombia',
            payerAccount: cfg.get('hr_payroll_payer_account') || '',
            payerAccountType: cfg.get('hr_payroll_payer_account_type') || 'ahorros',
            bancolombiaAgreement: cfg.get('hr_payroll_payer_bancolombia_agreement') || '',
            daviviendaAgreement: cfg.get('hr_payroll_payer_davivienda_agreement') || '',
            bogotaAgreement: cfg.get('hr_payroll_payer_bogota_agreement') || '',
        };

        const readinessErrors = validateBankExportReadiness(bank as BankExportFormat, payees, payer);
        if (readinessErrors.length > 0) {
            return NextResponse.json(
                { success: false, error: 'Datos bancarios incompletos para dispersión.', details: readinessErrors },
                { status: 422 }
            );
        }

        const file = generateBankDispersionFile(bank as BankExportFormat, payees, payer);

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'BANK_DISPERSION_EXPORT',
            module: 'PAYROLL',
            details: { ...auditRef, count: file.count, total_cop: file.totalCop },
        });

        const bodyOut: BodyInit = typeof file.data === 'string' ? file.data : new Uint8Array(file.data);
        return new NextResponse(bodyOut, {
            status: 200,
            headers: {
                'Content-Type': file.contentType,
                'Content-Disposition': `attachment; filename="${file.filename}"`,
            },
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/bank-export', { module: 'hr/bank-export' });
    }
}
