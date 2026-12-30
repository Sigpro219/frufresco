import { jsPDF } from 'jspdf';
import { getBogotaDateString } from '@/lib/dateUtils';
import type { BadgeQrSvgPair, CollaboratorBadgePrintData, CompanyLetterhead } from './hrGoldenPrint';

const CR80_WIDTH_MM = 54;
const CR80_HEIGHT_MM = 85.6;

async function loadImageAsDataUrl(src: string, format: 'PNG' | 'JPEG'): Promise<{ dataUrl: string; width: number; height: number } | null> {
    if (typeof window === 'undefined' || !src) return null;
    try {
        const res = await fetch(src, { mode: 'cors', cache: 'no-store' });
        if (!res.ok) return null;
        const blob = await res.blob();
        const bitmapUrl = URL.createObjectURL(blob);
        try {
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = () => reject(new Error('Image load error'));
                el.src = bitmapUrl;
            });
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || 320;
            canvas.height = img.naturalHeight || 320;
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            if (format === 'JPEG') {
                ctx.fillStyle = '#FFFFFF';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
            }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const mime = format === 'PNG' ? 'image/png' : 'image/jpeg';
            return { dataUrl: canvas.toDataURL(mime, 0.92), width: canvas.width, height: canvas.height };
        } finally {
            URL.revokeObjectURL(bitmapUrl);
        }
    } catch {
        return null;
    }
}

async function svgMarkupToPngDataUrl(svgMarkup: string, pxSize = 360): Promise<string | null> {
    if (typeof window === 'undefined' || !svgMarkup.trim().startsWith('<svg')) return null;
    try {
        const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        try {
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = () => reject(new Error('SVG load error'));
                el.src = url;
            });
            const canvas = document.createElement('canvas');
            canvas.width = pxSize;
            canvas.height = pxSize;
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, pxSize, pxSize);
            ctx.drawImage(img, 0, 0, pxSize, pxSize);
            return canvas.toDataURL('image/png');
        } finally {
            URL.revokeObjectURL(url);
        }
    } catch {
        return null;
    }
}

function hasUsableRealPhoto(collaborator: CollaboratorBadgePrintData): boolean {
    if (collaborator.has_real_photo !== undefined) {
        return collaborator.has_real_photo && Boolean(collaborator.portrait_url);
    }
    return Boolean(collaborator.portrait_url && !collaborator.portrait_url.startsWith('/avatars/'));
}

export async function downloadCr80BadgesPdf(
    company: CompanyLetterhead,
    batch: Array<{ collaborator: CollaboratorBadgePrintData; qrSvgs: BadgeQrSvgPair }>
): Promise<void> {
    if (!batch.length) return;
    const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [CR80_WIDTH_MM, CR80_HEIGHT_MM],
        compress: true,
    });

    const logoAsset = await loadImageAsDataUrl('/logo.png', 'PNG');

    for (let i = 0; i < batch.length; i++) {
        const { collaborator, qrSvgs } = batch[i];
        if (i > 0) doc.addPage([CR80_WIDTH_MM, CR80_HEIGHT_MM], 'portrait');

        const [frontQrPng, backQrPng, photoAsset] = await Promise.all([
            svgMarkupToPngDataUrl(qrSvgs.qrSvgFront, 320),
            svgMarkupToPngDataUrl(qrSvgs.qrSvgBack, 380),
            hasUsableRealPhoto(collaborator) && collaborator.portrait_url
                ? loadImageAsDataUrl(collaborator.portrait_url, 'JPEG')
                : Promise.resolve(null),
        ]);

        // --- PAGINA IMPAR: FRENTE CR80 (54 x 85.6 mm) ---
        doc.setFillColor(255, 255, 255);
        doc.rect(0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM, 'F');

        doc.setFillColor(6, 95, 70);
        doc.rect(0, 0, CR80_WIDTH_MM, 2.5, 'F');

        if (logoAsset) {
            const logoH = 14;
            const logoW = Math.min(46, (logoAsset.width / Math.max(1, logoAsset.height)) * logoH);
            doc.addImage(logoAsset.dataUrl, 'PNG', (CR80_WIDTH_MM - logoW) / 2, 3.2, logoW, logoH);
        } else {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(12);
            doc.setTextColor(6, 95, 70);
            doc.text('FRUFRESCO', CR80_WIDTH_MM / 2, 11, { align: 'center' });
        }

        // Marco retrato 24 x 28 mm
        const photoX = (CR80_WIDTH_MM - 24) / 2;
        const photoY = 17.8;
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(13, 122, 87);
        doc.setLineWidth(0.5);
        doc.roundedRect(photoX, photoY, 24, 28, 2.5, 2.5, 'FD');

        if (photoAsset) {
            doc.addImage(photoAsset.dataUrl, 'JPEG', photoX + 0.4, photoY + 0.4, 23.2, 27.2);
        } else {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.5);
            doc.setTextColor(100, 116, 139);
            doc.text('FOTO PENDIENTE', CR80_WIDTH_MM / 2, photoY + 13, { align: 'center' });
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(5.5);
            doc.text('DE ENROLAR', CR80_WIDTH_MM / 2, photoY + 16.5, { align: 'center' });
        }

        // Nombre y cargo
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.4);
        doc.setTextColor(15, 23, 42);
        const nameLines = doc.splitTextToSize(String(collaborator.contact_name || 'Colaborador').toUpperCase(), 48).slice(0, 2);
        doc.text(nameLines, CR80_WIDTH_MM / 2, 49.2, { align: 'center', lineHeightFactor: 1.15 });

        const roleText = String(collaborator.role || 'COLABORADOR').toUpperCase().slice(0, 28);
        const pillY = nameLines.length > 1 ? 54.6 : 51.8;
        doc.setFillColor(236, 253, 245);
        doc.setDrawColor(167, 243, 208);
        doc.setLineWidth(0.25);
        doc.roundedRect(7, pillY, 40, 4.4, 2, 2, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.8);
        doc.setTextColor(6, 95, 70);
        doc.text(roleText, CR80_WIDTH_MM / 2, pillY + 3, { align: 'center' });

        // Pie de frente: Datos izquierda + QR 18x18mm derecha
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.line(3, 60.8, CR80_WIDTH_MM - 3, 60.8);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        doc.setTextColor(15, 23, 42);
        doc.text(`${collaborator.document_type || 'CC'} ${collaborator.document_id || 'N/A'}`, 3.2, 65.5);

        const rhText = `RH ${collaborator.blood_type || 'N/D'}`;
        doc.setFillColor(220, 38, 38);
        doc.roundedRect(3.2, 67.5, 13.5, 4.6, 1, 1, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.4);
        doc.setTextColor(255, 255, 255);
        doc.text(rhText, 9.95, 70.7, { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.6);
        doc.setTextColor(71, 85, 105);
        const siteLines = doc.splitTextToSize(String(collaborator.site || 'Planta Principal'), 24).slice(0, 2);
        doc.text(siteLines, 3.2, 75.8, { lineHeightFactor: 1.15 });

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.25);
        doc.roundedRect(29, 62.2, 21.8, 21.8, 1.2, 1.2, 'FD');
        if (frontQrPng) {
            doc.addImage(frontQrPng, 'PNG', 30.9, 64.1, 18, 18);
        }

        // --- PAGINA PAR: REVERSO CR80 (54 x 85.6 mm) ---
        doc.addPage([CR80_WIDTH_MM, CR80_HEIGHT_MM], 'portrait');
        doc.setFillColor(255, 255, 255);
        doc.rect(0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM, 'F');

        doc.setFillColor(6, 95, 70);
        doc.roundedRect(3, 3, CR80_WIDTH_MM - 6, 7.2, 1.5, 1.5, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.1);
        doc.setTextColor(255, 255, 255);
        doc.text('EMERGENCIAS Y SEGURIDAD', CR80_WIDTH_MM / 2, 6.2, { align: 'center' });
        doc.text('INDUSTRIAL', CR80_WIDTH_MM / 2, 9.0, { align: 'center' });

        doc.setFillColor(254, 242, 242);
        doc.setDrawColor(254, 202, 202);
        doc.setLineWidth(0.3);
        doc.roundedRect(3, 12.2, CR80_WIDTH_MM - 6, 7.6, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.2);
        doc.setTextColor(153, 27, 27);
        doc.text('GRUPO SANGUINEO', 5, 17);
        doc.setFontSize(11);
        doc.setTextColor(220, 38, 38);
        doc.text(collaborator.blood_type || 'N/D', CR80_WIDTH_MM - 5, 17.4, { align: 'right' });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.2);
        doc.setTextColor(15, 23, 42);
        doc.text(`EPS: ${String(collaborator.eps_name || 'No registrada').slice(0, 32)}`, 3.2, 23.8);
        doc.text(`ARL: ${String(collaborator.arl_name || 'No registrada').slice(0, 32)}`, 3.2, 27.6);

        doc.setDrawColor(226, 232, 240);
        doc.line(3.2, 29.8, CR80_WIDTH_MM - 3.2, 29.8);

        const hasEmerg = Boolean(collaborator.emergency_contact_name || collaborator.emergency_contact_phone);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.5);
        doc.setTextColor(71, 85, 105);
        doc.text('CONTACTO DE EMERGENCIA', 3.2, 33.2);
        doc.setFontSize(6.8);
        if (hasEmerg) {
            doc.setTextColor(15, 23, 42);
            doc.text(String(collaborator.emergency_contact_name || 'Familiar registrado').slice(0, 30), 3.2, 36.8);
            if (collaborator.emergency_contact_phone) {
                doc.setTextColor(6, 95, 70);
                doc.text(String(collaborator.emergency_contact_phone).slice(0, 24), 3.2, 40.4);
            }
        } else {
            doc.setTextColor(100, 116, 139);
            doc.text('No registrado', 3.2, 36.8);
        }

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(13, 44.2, 28, 28, 1.5, 1.5, 'FD');
        if (backQrPng) {
            doc.addImage(backQrPng, 'PNG', 15, 46.2, 24, 24);
        }

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.0);
        doc.setTextColor(71, 85, 105);
        const footerLines = doc.splitTextToSize(
            `Documento personal e intransferible - ${company.name}. Devolver a Talento Humano (${company.phone}).`,
            CR80_WIDTH_MM - 6
        ).slice(0, 3);
        doc.text(footerLines, CR80_WIDTH_MM / 2, 76.5, { align: 'center', lineHeightFactor: 1.2 });
    }

    const safeSingle = String(batch[0]?.collaborator.contact_name || 'Colaborador')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9_-]+/g, '_')
        .slice(0, 32);
    const filename = batch.length === 1
        ? `Carnet_CR80_${safeSingle}.pdf`
        : `Carnets_FruFresco_CR80_${batch.length}_${getBogotaDateString()}.pdf`;

    doc.save(filename);
}
