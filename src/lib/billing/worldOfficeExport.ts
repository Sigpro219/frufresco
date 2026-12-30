export interface WorldOfficeImportRow {
    invoice_number: string;
    payment_date: string;
    amount_received: number;
    reference_number: string | null;
}

export interface WorldOfficeExportPayment {
    id: string;
    payment_date: string;
    origin: string;
    payment_method: string;
    reference_number: string | null;
    bank_name: string | null;
    amount_received: number;
    status: 'posted' | 'voided';
}

export function parseWorldOfficeImportCsv(csvText: string, fallbackDate: string): WorldOfficeImportRow[] {
    return csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
            const [invoice_number, payment_date, amount_received, reference_number] = line
                .split(/[,\t;]/)
                .map((s) => s.trim());
            return {
                invoice_number: invoice_number || '',
                payment_date: payment_date || fallbackDate,
                amount_received: Number(amount_received || 0),
                reference_number: reference_number || null,
            };
        })
        .filter((r) => r.invoice_number.length > 0 && Number.isFinite(r.amount_received));
}

function escapeCsvCell(val: string | number | null | undefined): string {
    const raw = String(val ?? '');
    const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    if (neutralized.includes(',') || neutralized.includes('"') || neutralized.includes('\n')) {
        return `"${neutralized.replace(/"/g, '""')}"`;
    }
    return neutralized;
}

export function escapeHtmlText(val: string | number | null | undefined): string {
    return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function buildWorldOfficeRcCsv(payments: WorldOfficeExportPayment[]): string {
    const header = ['Fecha', 'Recibo_ID', 'Origen', 'Metodo', 'Banco', 'Referencia', 'Monto_COP', 'Estado'];
    const lines = [header.join(',')];
    for (const p of payments) {
        lines.push(
            [
                escapeCsvCell(p.payment_date),
                escapeCsvCell(`RC-${p.id.slice(0, 8).toUpperCase()}`),
                escapeCsvCell(p.origin),
                escapeCsvCell(p.payment_method),
                escapeCsvCell(p.bank_name || ''),
                escapeCsvCell(p.reference_number || ''),
                escapeCsvCell(Math.round(Number(p.amount_received || 0) * 100) / 100),
                escapeCsvCell(p.status === 'posted' ? 'Aplicado' : 'Anulado'),
            ].join(',')
        );
    }
    return lines.join('\n');
}
