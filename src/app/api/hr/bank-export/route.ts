import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import {
    generateBankDispersionFile,
    validateBankExportReadiness,
    type BankExportFormat,
    type BankPayeeRecord,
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
        const bank = (searchParams.get('bank') || 'bancolombia_pab') as BankExportFormat;
        if (!['bancolombia_pab', 'davivienda', 'bogota', 'excel'].includes(bank)) {
            return NextResponse.json({ success: false, error: 'Formato bancario no soportado.' }, { status: 400 });
        }
        if (!periodId) {
            return NextResponse.json({ success: false, error: 'periodId requerido.' }, { status: 400 });
        }

        const { data: period } = await supabaseAdmin
            .from('payroll_periods')
            .select('*')
            .eq('id', periodId)
            .maybeSingle();

        if (!period || period.status !== 'closed') {
            return NextResponse.json(
                { success: false, error: 'Solo se puede generar dispersión bancaria de periodos cerrados (status = closed).' },
                { status: 422 }
            );
        }

        const [{ data: slips }, { data: collabs }, { data: settingsRows }] = await Promise.all([
            supabaseAdmin
                .from('payroll_payslips')
                .select('collaborator_id, collaborator_name, document_id, net_pay')
                .eq('period_id', periodId)
                .order('collaborator_name', { ascending: true }),
            supabaseAdmin
                .from('collaborators')
                .select('id, document_type, document_id, bank_name, bank_account_type, bank_account'),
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
        ]);

        const cMap = new Map<string, any>();
        (collabs || []).forEach((c: any) => cMap.set(c.id, c));
        const cfg = new Map<string, string>();
        (settingsRows || []).forEach((r: any) => cfg.set(r.key, String(r.value || '')));

        const payees: BankPayeeRecord[] = (slips || []).map((s: any) => {
            const c = cMap.get(s.collaborator_id) || {};
            return {
                collaboratorId: s.collaborator_id,
                name: s.collaborator_name,
                documentType: c.document_type || 'CC',
                documentId: String(c.document_id || s.document_id || ''),
                bankName: String(c.bank_name || ''),
                accountType: String(c.bank_account_type || ''),
                accountNumber: String(c.bank_account || ''),
                amountCop: Math.round(Number(s.net_pay) || 0),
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

        const readinessErrors = validateBankExportReadiness(bank, payees, payer);
        if (readinessErrors.length > 0) {
            return NextResponse.json(
                { success: false, error: 'Datos bancarios incompletos para dispersión.', details: readinessErrors },
                { status: 422 }
            );
        }

        const file = generateBankDispersionFile(bank, payees, payer);

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'BANK_DISPERSION_EXPORT',
            module: 'PAYROLL',
            details: { period_id: periodId, bank, count: file.count, total_cop: file.totalCop },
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
