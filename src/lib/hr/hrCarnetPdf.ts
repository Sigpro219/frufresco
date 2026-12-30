import { getBogotaDateString } from '@/lib/dateUtils';
import type { BadgeQrSvgPair, CollaboratorBadgePrintData, CompanyLetterhead } from './hrGoldenPrint';

const CR80_WIDTH_MM = 54;
const CR80_HEIGHT_MM = 85.6;

async function loadImageAsDataUrl(
    src: string,
    format: 'PNG' | 'JPEG',
    coverSize?: { width: number; height: number }
): Promise<{ dataUrl: string; width: number; height: number } | null> {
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
            const srcW = Math.max(1, img.naturalWidth || 320);
            const srcH = Math.max(1, img.naturalHeight || 320);
            const canvas = document.createElement('canvas');
            canvas.width = coverSize ? coverSize.width : srcW;
            canvas.height = coverSize ? coverSize.height : srcH;
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            if (format === 'JPEG') {
                ctx.fillStyle = '#FFFFFF';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
            }
            if (coverSize) {
                const targetRatio = coverSize.width / coverSize.height;
                const srcRatio = srcW / srcH;
                let sx = 0;
                let sy = 0;
                let sw = srcW;
                let sh = srcH;
                if (srcRatio > targetRatio) {
                    sw = srcH * targetRatio;
                    sx = (srcW - sw) / 2;
                } else if (srcRatio < targetRatio) {
                    sh = srcW / targetRatio;
                    sy = (srcH - sh) / 2;
                }
                ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
            } else {
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            }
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
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [CR80_WIDTH_MM, CR80_HEIGHT_MM],
        compress: true,
    });

    const logoSrc = company.logoUrl || '/logo.png';
    const logoAsset = (await loadImageAsDataUrl(logoSrc, 'PNG')) || (logoSrc !== '/logo.png' ? await loadImageAsDataUrl('/logo.png', 'PNG') : null);

    for (let i = 0; i < batch.length; i++) {
        const { collaborator, qrSvgs } = batch[i];
        if (i > 0) doc.addPage([CR80_WIDTH_MM, CR80_HEIGHT_MM], 'portrait');

        const [frontQrPng, backQrPng, photoAsset] = await Promise.all([
            svgMarkupToPngDataUrl(qrSvgs.qrSvgFront, 320),
            svgMarkupToPngDataUrl(qrSvgs.qrSvgBack, 380),
            hasUsableRealPhoto(collaborator) && collaborator.portrait_url
                ? loadImageAsDataUrl(collaborator.portrait_url, 'JPEG', { width: 320, height: 374 })
                : Promise.resolve(null),
        ]);

        // --- PAGINA IMPAR: FRENTE BICOLOR EJECUTIVO onFRU (54 x 85.6 mm) ---
        doc.setFillColor(255, 255, 255);
        doc.rect(0, 0, CR80_WIDTH_MM, 28, 'F');
        doc.setFillColor(2, 44, 34);
        doc.rect(0, 0, CR80_WIDTH_MM, 0.8, 'F');

        if (logoAsset) {
            const logoH = 13;
            const logoW = Math.min(44, (logoAsset.width / Math.max(1, logoAsset.height)) * logoH);
            doc.addImage(logoAsset.dataUrl, 'PNG', (CR80_WIDTH_MM - logoW) / 2, 2.2, logoW, logoH);
        } else {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(12);
            doc.setTextColor(2, 44, 34);
            doc.text('FRUFRESCO', CR80_WIDTH_MM / 2, 10, { align: 'center' });
        }

        // Cuerpo inferior verde bosque profundo (#022C22) + filete dorado (#C9A962)
        doc.setFillColor(2, 44, 34);
        doc.rect(0, 28, CR80_WIDTH_MM, CR80_HEIGHT_MM - 28, 'F');
        doc.setFillColor(201, 169, 98);
        doc.rect(0, 27.6, CR80_WIDTH_MM, 0.45, 'F');

        // Retrato en transicion (aro blanco + borde champan)
        const photoX = (CR80_WIDTH_MM - 22) / 2;
        const photoY = 16.5;
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(201, 169, 98);
        doc.setLineWidth(0.35);
        doc.roundedRect(photoX, photoY, 22, 25.5, 2.5, 2.5, 'FD');

        if (photoAsset) {
            doc.addImage(photoAsset.dataUrl, 'JPEG', photoX + 0.7, photoY + 0.7, 20.6, 24.1);
        } else {
            doc.setFillColor(248, 250, 252);
            doc.roundedRect(photoX + 0.7, photoY + 0.7, 20.6, 24.1, 1.8, 1.8, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.2);
            doc.setTextColor(100, 116, 139);
            doc.text('FOTO PENDIENTE', CR80_WIDTH_MM / 2, photoY + 12.2, { align: 'center' });
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(5.2);
            doc.text('DE ENROLAR', CR80_WIDTH_MM / 2, photoY + 15.5, { align: 'center' });
        }

        // Nombre blanco + cargo champan
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.4);
        doc.setTextColor(255, 255, 255);
        const nameLines = doc.splitTextToSize(String(collaborator.contact_name || 'Colaborador').toUpperCase(), 48).slice(0, 2);
        doc.text(nameLines, CR80_WIDTH_MM / 2, 46.5, { align: 'center', lineHeightFactor: 1.15 });

        const roleText = String(collaborator.role || 'COLABORADOR').toUpperCase().slice(0, 30);
        const roleY = nameLines.length > 1 ? 53.2 : 50.4;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.8);
        doc.setTextColor(226, 200, 130);
        doc.text(roleText, CR80_WIDTH_MM / 2, roleY, { align: 'center' });

        doc.setDrawColor(201, 169, 98);
        doc.setLineWidth(0.25);
        doc.line(23.5, roleY + 1.8, 30.5, roleY + 1.8);

        // Micro-grilla + QR frontal en capsula blanca
        doc.setDrawColor(92, 112, 92);
        doc.setLineWidth(0.2);
        doc.line(3, 60.2, CR80_WIDTH_MM - 3, 60.2);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.6);
        doc.setTextColor(134, 239, 172);
        doc.text('DOCUMENTO', 3.2, 63.6);

        doc.setFontSize(6.6);
        doc.setTextColor(255, 255, 255);
        doc.text(`${collaborator.document_type || 'CC'} ${collaborator.document_id || '—'}`, 3.2, 66.8);

        doc.setFillColor(248, 113, 113);
        doc.circle(4.0, 69.8, 0.75, 'F');
        doc.setFontSize(6.4);
        doc.setTextColor(255, 255, 255);
        doc.text(`RH ${collaborator.blood_type || 'Sin registrar'}`, 5.8, 70.6);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.5);
        doc.setTextColor(203, 213, 225);
        const siteLines = doc.splitTextToSize(String(collaborator.site || 'Planta Principal'), 24).slice(0, 2);
        doc.text(siteLines, 3.2, 74.6, { lineHeightFactor: 1.15 });

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(201, 169, 98);
        doc.setLineWidth(0.25);
        doc.roundedRect(29.2, 61.8, 21.6, 21.6, 1.5, 1.5, 'FD');
        if (frontQrPng) {
            doc.addImage(frontQrPng, 'PNG', 31.0, 63.6, 18, 18);
        }

        // --- PAGINA PAR: REVERSO SUIZO COORDINADO (54 x 85.6 mm) ---
        doc.addPage([CR80_WIDTH_MM, CR80_HEIGHT_MM], 'portrait');
        doc.setFillColor(255, 255, 255);
        doc.rect(0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM, 'F');

        doc.setFillColor(2, 44, 34);
        doc.rect(0, 0, CR80_WIDTH_MM, 9.6, 'F');
        doc.setFillColor(201, 169, 98);
        doc.rect(0, 9.6, CR80_WIDTH_MM, 0.4, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.1);
        doc.setTextColor(255, 255, 255);
        doc.text('SEGURIDAD INDUSTRIAL', CR80_WIDTH_MM / 2, 6.2, { align: 'center' });

        // Fila RH + Documento
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.8);
        doc.setTextColor(100, 116, 139);
        doc.text('GRUPO SANGUINEO', 3.2, 13.8);
        doc.text('DOCUMENTO', CR80_WIDTH_MM - 3.2, 13.8, { align: 'right' });

        doc.setFontSize(11.5);
        doc.setTextColor(185, 28, 28);
        doc.text(collaborator.blood_type || 'Sin registrar', 3.2, 18.2);
        doc.setFontSize(6.4);
        doc.setTextColor(15, 23, 42);
        doc.text(`${collaborator.document_type || 'CC'} ${collaborator.document_id || '—'}`, CR80_WIDTH_MM - 3.2, 17.6, { align: 'right' });

        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.25);
        doc.line(3.2, 20.0, CR80_WIDTH_MM - 3.2, 20.0);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.0);
        doc.setTextColor(15, 23, 42);
        doc.text(`EPS: ${String(collaborator.eps_name || 'No registrada').slice(0, 32)}`, 3.2, 23.6);
        doc.text(`ARL: ${String(collaborator.arl_name || 'No registrada').slice(0, 32)}`, 3.2, 27.0);

        doc.line(3.2, 29.0, CR80_WIDTH_MM - 3.2, 29.0);

        const hasEmerg = Boolean(collaborator.emergency_contact_name || collaborator.emergency_contact_phone);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.8);
        doc.setTextColor(100, 116, 139);
        doc.text('CONTACTO DE EMERGENCIA', 3.2, 32.2);
        doc.setFontSize(6.6);
        if (hasEmerg) {
            doc.setTextColor(15, 23, 42);
            doc.text(String(collaborator.emergency_contact_name || 'Familiar registrado').slice(0, 30), 3.2, 35.6);
            if (collaborator.emergency_contact_phone) {
                doc.setTextColor(6, 95, 70);
                doc.text(String(collaborator.emergency_contact_phone).slice(0, 24), 3.2, 38.8);
            }
        } else {
            doc.setTextColor(100, 116, 139);
            doc.text('No registrado', 3.2, 35.6);
        }

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(13.5, 42.0, 27, 27, 1.5, 1.5, 'FD');
        if (backQrPng) {
            doc.addImage(backQrPng, 'PNG', 15.0, 43.5, 24, 24);
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.6);
        doc.setTextColor(100, 116, 139);
        doc.text('ESCANEAR PARA VALIDACION', CR80_WIDTH_MM / 2, 72.2, { align: 'center' });

        // Banda institucional inferior (#022C22 + filete dorado)
        doc.setFillColor(2, 44, 34);
        doc.rect(0, 75.6, CR80_WIDTH_MM, 10, 'F');
        doc.setFillColor(201, 169, 98);
        doc.rect(0, 75.2, CR80_WIDTH_MM, 0.35, 'F');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(4.7);
        doc.setTextColor(226, 232, 240);
        doc.text(`Personal e intransferible - ${String(company.name).slice(0, 28)}`, CR80_WIDTH_MM / 2, 79.4, { align: 'center' });
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.0);
        doc.setTextColor(226, 200, 130);
        doc.text(`Devolver a Talento Humano (${company.phone})`, CR80_WIDTH_MM / 2, 82.8, { align: 'center' });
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
