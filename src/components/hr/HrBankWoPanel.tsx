'use client';

import React, { useState } from 'react';
import { Download, Printer, Unlock, FileSpreadsheet, Building2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
    buildConsolidatedPayrollPrintHtml,
    buildPayslipPrintHtml,
    openGoldenPrintWindow,
    type CompanyLetterhead,
} from '@/lib/hr/hrGoldenPrint';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    period: { id: string; period_start: string; period_end: string; half_label: string; status: string } | null;
    payslips: any[];
    company: CompanyLetterhead;
    onReopened: () => void;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrBankWoPanel({ hrRole, period, payslips, company, onReopened, onNotify }: Props) {
    const canDownloadSensitive = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'auditor';
    const canReopen = hrRole === 'admin' || hrRole === 'manager';
    const [showReopenInput, setShowReopenInput] = useState(false);
    const [reopenReason, setReopenReason] = useState('');
    const [busy, setBusy] = useState(false);

    if (!period) return null;
    const isClosed = period.status === 'closed';
    const periodLabel = `${period.half_label} (${period.period_start} a ${period.period_end})`;

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const downloadFile = async (url: string, fallbackName: string) => {
        setBusy(true);
        try {
            const token = await getToken();
            const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                const details = Array.isArray(err?.details) ? ` (${err.details.slice(0, 3).join(' | ')})` : '';
                onNotify(`${err.error || 'Error descargando archivo.'}${details}`, 'error');
                return;
            }
            const blob = await res.blob();
            const disp = res.headers.get('content-disposition') || '';
            const m = disp.match(/filename="([^"]+)"/);
            const filename = m?.[1] || fallbackName;
            const a = document.createElement('a');
            const objUrl = URL.createObjectURL(blob);
            a.href = objUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
            onNotify(`Archivo ${filename} descargado.`, 'success');
        } finally {
            setBusy(false);
        }
    };

    const handleReopen = async () => {
        if (reopenReason.trim().length < 3) {
            onNotify('Indica un motivo válido (mín. 3 caracteres) para reabrir.', 'warning');
            return;
        }
        setBusy(true);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/payslips', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'reopen_period', periodId: period.id, reopenReason: reopenReason.trim() }),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify(data.error || 'Error reabriendo periodo.', 'error');
                return;
            }
            onNotify('Periodo reabierto correctamente.', 'success');
            setShowReopenInput(false);
            setReopenReason('');
            onReopened();
        } finally {
            setBusy(false);
        }
    };

    return (
        <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '12px', padding: '0.85rem 1rem', display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                    type="button"
                    disabled={payslips.length === 0}
                    onClick={() => openGoldenPrintWindow(buildPayslipPrintHtml(company, periodLabel, payslips, window.location.origin))}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minHeight: '38px', backgroundColor: '#0F172A', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 12px', fontSize: '0.76rem', fontWeight: 800, cursor: payslips.length === 0 ? 'not-allowed' : 'pointer', opacity: payslips.length === 0 ? 0.45 : 1 }}
                >
                    <Printer size={14} /> Imprimir Lote ({payslips.length})
                </button>
                <button
                    type="button"
                    disabled={payslips.length === 0}
                    onClick={() => openGoldenPrintWindow(buildConsolidatedPayrollPrintHtml(company, periodLabel, payslips, window.location.origin))}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minHeight: '38px', backgroundColor: '#FFFFFF', color: '#0F172A', border: '1px solid #CBD5E1', borderRadius: '8px', padding: '7px 12px', fontSize: '0.76rem', fontWeight: 800, cursor: payslips.length === 0 ? 'not-allowed' : 'pointer', opacity: payslips.length === 0 ? 0.45 : 1 }}
                >
                    <FileSpreadsheet size={14} /> Planilla Consolidada
                </button>
            </div>

            {canDownloadSensitive && isClosed && (
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button type="button" disabled={busy} onClick={() => void downloadFile(`/api/hr/bank-export?periodId=${period.id}&bank=bancolombia_pab`, 'bancolombia_pab.txt')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 10px', fontSize: '0.74rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                        <Building2 size={13} /> Bancolombia PAB
                    </button>
                    <button type="button" disabled={busy} onClick={() => void downloadFile(`/api/hr/bank-export?periodId=${period.id}&bank=davivienda`, 'davivienda.txt')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#DC2626', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 10px', fontSize: '0.74rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                        <Download size={13} /> Davivienda
                    </button>
                    <button type="button" disabled={busy} onClick={() => void downloadFile(`/api/hr/bank-export?periodId=${period.id}&bank=bogota`, 'bogota.txt')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#1D4ED8', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 10px', fontSize: '0.74rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                        <Download size={13} /> B. Bogotá
                    </button>
                    <button type="button" disabled={busy} onClick={() => void downloadFile(`/api/hr/bank-export?periodId=${period.id}&bank=excel`, 'dispersion.xlsx')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#FFFFFF', color: '#0F172A', border: '1px solid #CBD5E1', borderRadius: '8px', padding: '7px 10px', fontSize: '0.74rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                        <FileSpreadsheet size={13} /> Excel Bancos
                    </button>
                    <button type="button" disabled={busy} onClick={() => void downloadFile(`/api/hr/payroll-wo-export?periodId=${period.id}`, 'world_office_nomina.xlsx')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#7C3AED', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 10px', fontSize: '0.74rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                        <FileSpreadsheet size={13} /> World Office
                    </button>
                    {canReopen && !showReopenInput && (
                        <button type="button" disabled={busy} onClick={() => setShowReopenInput(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#FEF3C7', color: '#92400E', border: '1px solid #F59E0B', borderRadius: '8px', padding: '7px 10px', fontSize: '0.74rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                            <Unlock size={13} /> Reabrir Periodo
                        </button>
                    )}
                    {canReopen && showReopenInput && (
                        <div style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                            <input type="text" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} placeholder="Motivo reapertura..." style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #F59E0B', fontSize: '0.74rem' }} />
                            <button type="button" disabled={busy} onClick={() => void handleReopen()} style={{ backgroundColor: '#D97706', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '6px 10px', fontSize: '0.74rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>Confirmar</button>
                            <button type="button" onClick={() => setShowReopenInput(false)} style={{ backgroundColor: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '6px 8px', fontSize: '0.74rem', cursor: 'pointer' }}>Cancelar</button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
