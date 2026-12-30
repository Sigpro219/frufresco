'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Camera, CreditCard, Download, Printer, ShieldAlert, Shuffle, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { HR_AVATAR_PRESET_VALUES } from '@/lib/hr/hrAvatarCatalog';
import { downloadCr80BadgesPdf } from '@/lib/hr/hrCarnetPdf';
import {
    buildCollaboratorBadgePrintHtml,
    buildCollaboratorBadgesBatchPrintHtml,
    openGoldenPrintWindow,
    type CollaboratorBadgePrintData,
    type CompanyLetterhead,
} from '@/lib/hr/hrGoldenPrint';

interface HrCarnetPreviewModalProps {
    open: boolean;
    onClose: () => void;
    items: CollaboratorBadgePrintData[];
    company?: CompanyLetterhead;
}

const DEFAULT_COMPANY: CompanyLetterhead = {
    name: 'INVESTMENTS CORTES SAS',
    nit: '901393217-5',
    phone: '313 398 9069',
};

export default function HrCarnetPreviewModal({
    open,
    onClose,
    items,
    company: companyProp,
}: HrCarnetPreviewModalProps) {
    const [company, setCompany] = useState<CompanyLetterhead>(companyProp || DEFAULT_COMPANY);
    const [previewIdx, setPreviewIdx] = useState(0);
    const [simulateAvatars, setSimulateAvatars] = useState(true);
    const [shuffleSeed, setShuffleSeed] = useState(0);
    const [downloadingPdf, setDownloadingPdf] = useState(false);
    const frontQrRefs = useRef<Array<HTMLDivElement | null>>([]);
    const backQrRefs = useRef<Array<HTMLDivElement | null>>([]);

    const missingPhotoCount = useMemo(
        () => items.filter((item) => !item.has_real_photo).length,
        [items]
    );

    useEffect(() => {
        if (companyProp) {
            setCompany(companyProp);
            return;
        }
        if (!open) return;
        let alive = true;
        supabase.auth.getSession().then(async ({ data }) => {
            const token = data?.session?.access_token;
            if (!token || !alive) return;
            const res = await fetch('/api/hr/settings', { headers: { Authorization: `Bearer ${token}` } });
            const json = await res.json().catch(() => null);
            if (!alive || !json?.success || !Array.isArray(json.settings)) return;
            const m = new Map<string, string>(json.settings.map((r: any) => [r.key, String(r.value || '')]));
            setCompany({
                name: m.get('hr_payroll_company_name') || DEFAULT_COMPANY.name,
                nit: m.get('hr_payroll_company_nit') || DEFAULT_COMPANY.nit,
                phone: m.get('hr_payroll_company_phone') || DEFAULT_COMPANY.phone,
                address: m.get('hr_payroll_company_address') || '',
                logoUrl: m.get('hr_payroll_company_logo_url') || '',
            });
        }).catch(() => {});
        return () => {
            alive = false;
        };
    }, [open, companyProp]);

    useEffect(() => {
        setPreviewIdx(0);
        setSimulateAvatars(missingPhotoCount > 0);
        setShuffleSeed((s) => s + 1);
    }, [open, items.length, missingPhotoCount]);

    if (!open || items.length === 0) return null;

    const safeIdx = Math.min(previewIdx, items.length - 1);
    const current = items[safeIdx];

    const buildBatchPayload = () =>
        items.map((collaborator, idx) => ({
            collaborator,
            qrSvgs: {
                qrSvgFront: frontQrRefs.current[idx]?.querySelector('svg')?.outerHTML || '',
                qrSvgBack: backQrRefs.current[idx]?.querySelector('svg')?.outerHTML || '',
            },
        }));

    const handleDownloadPdf = async () => {
        setDownloadingPdf(true);
        try {
            await downloadCr80BadgesPdf(company, buildBatchPayload());
        } finally {
            setDownloadingPdf(false);
        }
    };

    const handlePrintCarta = () => {
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        const batch = buildBatchPayload();
        if (batch.length === 1) {
            const html = buildCollaboratorBadgePrintHtml(company, batch[0].collaborator, batch[0].qrSvgs, origin);
            openGoldenPrintWindow(html);
            return;
        }
        const html = buildCollaboratorBadgesBatchPrintHtml(company, batch, origin);
        openGoldenPrintWindow(html);
    };

    const simulatedAvatarSrc = `/avatars/${HR_AVATAR_PRESET_VALUES[(safeIdx * 5 + shuffleSeed) % HR_AVATAR_PRESET_VALUES.length]}.jpg`;
    const previewPortraitSrc = current.has_real_photo && current.portrait_url
        ? current.portrait_url
        : simulateAvatars
            ? simulatedAvatarSrc
            : null;
    const qrPayload = current.qr_token || current.document_id || 'SIN-TOKEN';

    return (
        <div role="dialog" aria-modal="true" aria-label="Vista previa de Carnet CR80" style={{ position: 'fixed', inset: 0, zIndex: 9500, backgroundColor: 'rgba(15, 23, 42, 0.76)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <div style={{ width: 'min(920px, 96vw)', maxHeight: '94dvh', overflowY: 'auto', backgroundColor: '#FFFFFF', borderRadius: '16px', border: '1px solid #CBD5E1', padding: '1.25rem 1.4rem', display: 'flex', flexDirection: 'column', gap: '0.9rem', boxShadow: '0 24px 54px rgba(15,23,42,0.32)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 900, fontSize: '1.08rem', color: '#0F172A' }}>
                        <CreditCard size={20} color="#0D7A57" />
                        {items.length > 1 ? `Carnets CR80 en Lote (${items.length} colaboradores)` : `Carnet Vertical CR80 — ${current.contact_name}`}
                    </div>
                    <button type="button" onClick={onClose} style={{ border: '1px solid #CBD5E1', background: '#F8FAFC', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem', fontWeight: 700, color: '#0F172A' }}>
                        <X size={15} /> Cerrar
                    </button>
                </div>

                {missingPhotoCount > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', backgroundColor: '#FFFBEB', border: '1px solid #FCD34D', borderRadius: '10px', padding: '8px 12px' }}>
                        <div style={{ fontSize: '0.78rem', color: '#92400E', lineHeight: 1.35 }}>
                            <strong>Foto real obligatoria para imprenta:</strong> {missingPhotoCount} de {items.length} sin foto enrolada aún. El PDF exportado mostrará <em>FOTO PENDIENTE</em> hasta enrolar en planta; los avatares son solo para validar este diseño.
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.77rem', fontWeight: 800, color: '#78350F', cursor: 'pointer' }}>
                                <input type="checkbox" checked={simulateAvatars} onChange={(e) => setSimulateAvatars(e.target.checked)} />
                                Probar avatares al azar (solo vista previa)
                            </label>
                            {simulateAvatars && (
                                <button type="button" onClick={() => setShuffleSeed((s) => s + 1)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 9px', borderRadius: '6px', border: '1px solid #D97706', backgroundColor: '#FFFFFF', color: '#92400E', fontSize: '0.74rem', fontWeight: 800, cursor: 'pointer' }}>
                                    <Shuffle size={12} /> Mezclar
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {items.length > 1 && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', backgroundColor: '#F8FAFC', borderRadius: '8px', padding: '7px 12px', border: '1px solid #E2E8F0' }}>
                        <span style={{ fontSize: '0.84rem', fontWeight: 700, color: '#334155' }}>
                            Vista previa {safeIdx + 1} de {items.length}: <strong style={{ color: '#0F172A' }}>{current.contact_name}</strong>
                        </span>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            <button type="button" disabled={safeIdx === 0} onClick={() => setPreviewIdx((i) => Math.max(0, i - 1))} style={{ padding: '5px 12px', borderRadius: '7px', border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: safeIdx === 0 ? 'not-allowed' : 'pointer', fontSize: '0.78rem', fontWeight: 700 }}>Anterior</button>
                            <button type="button" disabled={safeIdx >= items.length - 1} onClick={() => setPreviewIdx((i) => Math.min(items.length - 1, i + 1))} style={{ padding: '5px 12px', borderRadius: '7px', border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: safeIdx >= items.length - 1 ? 'not-allowed' : 'pointer', fontSize: '0.78rem', fontWeight: 700 }}>Siguiente</button>
                        </div>
                    </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'center', gap: '28px', flexWrap: 'wrap', padding: '1rem', backgroundColor: '#F1F5F9', borderRadius: '14px' }}>
                    {/* Frente CR80 ampliado (290x460px = escala ~1.35x de 54x85.6mm) */}
                    <div style={{ width: '290px', height: '460px', backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #CBD5E1', boxShadow: '0 10px 26px rgba(15,23,42,0.12)', padding: '16px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', position: 'relative', overflow: 'hidden' }}>
                        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '12px', backgroundColor: '#065F46' }} />
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: '4px' }}>
                            <img src="/logo.png" alt="FruFresco" style={{ height: '74px', width: 'auto', objectFit: 'contain' }} />
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                            <div style={{ width: '120px', height: '140px', borderRadius: '12px', overflow: 'hidden', border: '2.5px solid #0D7A57', backgroundColor: '#ECFDF5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                {previewPortraitSrc ? (
                                    <img src={previewPortraitSrc} alt={current.contact_name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px', color: '#64748B', textAlign: 'center', padding: '10px' }}>
                                        <Camera size={26} />
                                        <span style={{ fontSize: '10px', fontWeight: 800, lineHeight: 1.2 }}>FOTO PENDIENTE DE ENROLAR</span>
                                    </div>
                                )}
                            </div>
                            <div style={{ fontSize: '16px', fontWeight: 900, color: '#0F172A', textAlign: 'center', lineHeight: 1.15, marginTop: '10px' }}>{current.contact_name}</div>
                            <div style={{ marginTop: '6px', backgroundColor: '#ECFDF5', color: '#065F46', border: '1px solid #A7F3D0', borderRadius: '999px', padding: '3px 12px', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase' }}>{current.role || 'COLABORADOR'}</div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '10px', borderTop: '1px solid #E2E8F0', paddingTop: '10px' }}>
                            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                <div style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A' }}>{current.document_type || 'CC'} {current.document_id || 'N/A'}</div>
                                <div style={{ display: 'inline-flex', alignSelf: 'flex-start', backgroundColor: '#DC2626', color: '#FFFFFF', borderRadius: '5px', padding: '3px 8px', fontSize: '11.5px', fontWeight: 900 }}>RH {current.blood_type || 'N/D'}</div>
                                <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#475569', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{current.site || 'Planta Principal'}</div>
                            </div>
                            <div style={{ padding: '6px', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '8px', flexShrink: 0 }}>
                                <QRCodeSVG value={qrPayload} size={84} level="M" />
                            </div>
                        </div>
                    </div>

                    {/* Reverso CR80 ampliado (290x460px) */}
                    <div style={{ width: '290px', height: '460px', backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #CBD5E1', boxShadow: '0 10px 26px rgba(15,23,42,0.12)', padding: '16px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                        <div>
                            <div style={{ backgroundColor: '#065F46', color: '#FFFFFF', borderRadius: '8px', padding: '7px 10px', textAlign: 'center', fontSize: '11px', fontWeight: 900, letterSpacing: '0.06em', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                                <ShieldAlert size={14} /> EMERGENCIAS Y SEGURIDAD INDUSTRIAL
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '11px', padding: '8px 11px', borderRadius: '8px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }}>
                                <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#991B1B' }}>GRUPO SANGUÍNEO</span>
                                <span style={{ fontSize: '20px', fontWeight: 900, color: '#DC2626' }}>{current.blood_type || 'N/D'}</span>
                            </div>
                            <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '7px', fontSize: '12px', color: '#0F172A' }}>
                                <div><strong style={{ color: '#475569' }}>EPS:</strong> {current.eps_name || 'No registrada'}</div>
                                <div><strong style={{ color: '#475569' }}>ARL:</strong> {current.arl_name || 'No registrada'}</div>
                                <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '8px' }}>
                                    <div style={{ fontWeight: 800, color: '#475569', fontSize: '10.5px' }}>CONTACTO DE EMERGENCIA</div>
                                    {current.emergency_contact_name || current.emergency_contact_phone ? (
                                        <>
                                            <div style={{ fontWeight: 900, fontSize: '13px', marginTop: '2px', color: '#0F172A' }}>{current.emergency_contact_name || 'Familiar registrado'}</div>
                                            {current.emergency_contact_phone && (
                                                <div style={{ fontWeight: 800, color: '#065F46', fontSize: '12.5px' }}>{current.emergency_contact_phone}</div>
                                            )}
                                        </>
                                    ) : (
                                        <div style={{ fontWeight: 700, fontSize: '12px', marginTop: '2px', color: '#64748B' }}>No registrado</div>
                                    )}
                                </div>
                            </div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                            <div style={{ padding: '6px', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '8px' }}>
                                <QRCodeSVG value={qrPayload} size={114} level="M" />
                            </div>
                            <div style={{ fontSize: '9.5px', color: '#475569', textAlign: 'center', lineHeight: 1.3 }}>
                                Documento personal e intransferible · {company.name}<br />
                                Devolver a Talento Humano ({company.phone})
                            </div>
                        </div>
                    </div>
                </div>

                {/* Contenedor oculto para serialización SVG exacta de todos los items */}
                <div style={{ position: 'absolute', left: '-9999px', top: '-9999px', visibility: 'hidden' }} aria-hidden="true">
                    {items.map((item, idx) => {
                        const val = item.qr_token || item.document_id || 'SIN-TOKEN';
                        return (
                            <React.Fragment key={`${item.document_id || idx}-${idx}`}>
                                <div ref={(el) => { frontQrRefs.current[idx] = el; }}>
                                    <QRCodeSVG value={val} size={180} level="M" />
                                </div>
                                <div ref={(el) => { backQrRefs.current[idx] = el; }}>
                                    <QRCodeSVG value={val} size={220} level="M" />
                                </div>
                            </React.Fragment>
                        );
                    })}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px', borderTop: '1px solid #E2E8F0', paddingTop: '0.8rem' }}>
                    <span style={{ fontSize: '0.75rem', color: '#475569' }}>
                        Formato PDF: <strong>54 × 85.6 mm (CR80)</strong> · Página impar Frente / Página par Reverso.
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        <button type="button" onClick={onClose} style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#0F172A', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}>Cancelar</button>
                        <button type="button" onClick={handlePrintCarta} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '8px', border: '1px solid #0D7A57', backgroundColor: '#ECFDF5', color: '#065F46', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer' }}>
                            <Printer size={15} /> Imprimir (Carta)
                        </button>
                        <button type="button" disabled={downloadingPdf} onClick={handleDownloadPdf} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.82rem', cursor: downloadingPdf ? 'wait' : 'pointer', opacity: downloadingPdf ? 0.75 : 1 }}>
                            <Download size={15} /> {downloadingPdf ? 'Generando PDF...' : items.length > 1 ? `Descargar PDF Imprenta CR80 (${items.length})` : 'Descargar PDF Imprenta CR80'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
