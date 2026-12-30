'use client';

import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Printer, X, ShieldAlert, CreditCard } from 'lucide-react';
import { supabase } from '@/lib/supabase';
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
    const frontQrRefs = useRef<Array<HTMLDivElement | null>>([]);
    const backQrRefs = useRef<Array<HTMLDivElement | null>>([]);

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
    }, [open, items.length]);

    if (!open || items.length === 0) return null;

    const current = items[Math.min(previewIdx, items.length - 1)];

    const handlePrint = () => {
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        if (items.length === 1) {
            const frontSvg = frontQrRefs.current[0]?.querySelector('svg')?.outerHTML || '';
            const backSvg = backQrRefs.current[0]?.querySelector('svg')?.outerHTML || '';
            const html = buildCollaboratorBadgePrintHtml(
                company,
                items[0],
                { qrSvgFront: frontSvg, qrSvgBack: backSvg },
                origin
            );
            openGoldenPrintWindow(html);
            return;
        }
        const batch = items.map((collaborator, idx) => ({
            collaborator,
            qrSvgs: {
                qrSvgFront: frontQrRefs.current[idx]?.querySelector('svg')?.outerHTML || '',
                qrSvgBack: backQrRefs.current[idx]?.querySelector('svg')?.outerHTML || '',
            },
        }));
        const html = buildCollaboratorBadgesBatchPrintHtml(company, batch, origin);
        openGoldenPrintWindow(html);
    };

    const portraitSrc = current.portrait_url || '/avatars/neutral_01.jpg';
    const qrPayload = current.qr_token || current.document_id || 'SIN-TOKEN';

    return (
        <div role="dialog" aria-modal="true" aria-label="Vista previa de Carnet CR80" style={{ position: 'fixed', inset: 0, zIndex: 9500, backgroundColor: 'rgba(15, 23, 42, 0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <div style={{ width: 'min(700px, 100%)', maxHeight: '92dvh', overflowY: 'auto', backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #CBD5E1', padding: '1.15rem', display: 'flex', flexDirection: 'column', gap: '1rem', boxShadow: '0 20px 44px rgba(15,23,42,0.28)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>
                        <CreditCard size={18} color="#0D7A57" />
                        {items.length > 1 ? `Carnets CR80 en Lote (${items.length} colaboradores)` : `Carnet Vertical CR80 — ${current.contact_name}`}
                    </div>
                    <button type="button" onClick={onClose} style={{ border: '1px solid #CBD5E1', background: '#F8FAFC', borderRadius: '8px', padding: '6px 10px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.78rem', fontWeight: 700, color: '#0F172A' }}>
                        <X size={14} /> Cerrar
                    </button>
                </div>

                {items.length > 1 && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', backgroundColor: '#F8FAFC', borderRadius: '8px', padding: '6px 10px', border: '1px solid #E2E8F0' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155' }}>
                            Vista previa {previewIdx + 1} de {items.length}: <strong>{current.contact_name}</strong>
                        </span>
                        <div style={{ display: 'flex', gap: '6px' }}>
                            <button type="button" disabled={previewIdx === 0} onClick={() => setPreviewIdx((i) => Math.max(0, i - 1))} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: previewIdx === 0 ? 'not-allowed' : 'pointer', fontSize: '0.75rem', fontWeight: 700 }}>Anterior</button>
                            <button type="button" disabled={previewIdx >= items.length - 1} onClick={() => setPreviewIdx((i) => Math.min(items.length - 1, i + 1))} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: previewIdx >= items.length - 1 ? 'not-allowed' : 'pointer', fontSize: '0.75rem', fontWeight: 700 }}>Siguiente</button>
                        </div>
                    </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'center', gap: '20px', flexWrap: 'wrap', padding: '0.5rem 0', backgroundColor: '#F1F5F9', borderRadius: '12px' }}>
                    {/* Frente CR80 */}
                    <div style={{ width: '216px', height: '342px', backgroundColor: '#FFFFFF', borderRadius: '10px', border: '1px solid #CBD5E1', boxShadow: '0 8px 20px rgba(15,23,42,0.1)', padding: '12px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', position: 'relative', overflow: 'hidden' }}>
                        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '9px', backgroundColor: '#065F46' }} />
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: '8px' }}>
                            <img src="/logo.png" alt="FruFresco" style={{ height: '32px', width: 'auto', objectFit: 'contain' }} />
                            <div style={{ fontSize: '8px', fontWeight: 800, letterSpacing: '0.1em', color: '#065F46', marginTop: '3px' }}>IDENTIFICACIÓN PLANTA</div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                            <div style={{ width: '96px', height: '112px', borderRadius: '10px', overflow: 'hidden', border: '2px solid #0D7A57', backgroundColor: '#ECFDF5' }}>
                                <img src={portraitSrc} alt={current.contact_name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            </div>
                            <div style={{ fontSize: '12.5px', fontWeight: 900, color: '#0F172A', textAlign: 'center', lineHeight: 1.15, marginTop: '7px' }}>{current.contact_name}</div>
                            <div style={{ marginTop: '4px', backgroundColor: '#ECFDF5', color: '#065F46', border: '1px solid #A7F3D0', borderRadius: '999px', padding: '2px 9px', fontSize: '8.5px', fontWeight: 800, textTransform: 'uppercase' }}>{current.role || 'COLABORADOR'}</div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', borderTop: '1px solid #E2E8F0', paddingTop: '7px' }}>
                            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                <div style={{ fontSize: '9px', fontWeight: 800, color: '#0F172A' }}>{current.document_type || 'CC'} {current.document_id || 'N/A'}</div>
                                <div style={{ display: 'inline-flex', alignSelf: 'flex-start', backgroundColor: '#DC2626', color: '#FFFFFF', borderRadius: '4px', padding: '2px 6px', fontSize: '9px', fontWeight: 900 }}>RH {current.blood_type || 'N/D'}</div>
                                <div style={{ fontSize: '8px', fontWeight: 700, color: '#475569', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{current.site || 'Planta Principal'}</div>
                            </div>
                            <div style={{ padding: '4px', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '6px', flexShrink: 0 }}>
                                <QRCodeSVG value={qrPayload} size={64} level="M" />
                            </div>
                        </div>
                    </div>

                    {/* Reverso CR80 */}
                    <div style={{ width: '216px', height: '342px', backgroundColor: '#FFFFFF', borderRadius: '10px', border: '1px solid #CBD5E1', boxShadow: '0 8px 20px rgba(15,23,42,0.1)', padding: '12px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                        <div>
                            <div style={{ backgroundColor: '#065F46', color: '#FFFFFF', borderRadius: '6px', padding: '5px 8px', textAlign: 'center', fontSize: '8.5px', fontWeight: 900, letterSpacing: '0.06em', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                                <ShieldAlert size={11} /> EMERGENCIAS Y SEGURIDAD INDUSTRIAL
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '8px', padding: '6px 8px', borderRadius: '6px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }}>
                                <span style={{ fontSize: '9px', fontWeight: 800, color: '#991B1B' }}>GRUPO SANGUÍNEO</span>
                                <span style={{ fontSize: '15px', fontWeight: 900, color: '#DC2626' }}>{current.blood_type || 'N/D'}</span>
                            </div>
                            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '9px', color: '#0F172A' }}>
                                <div><strong style={{ color: '#475569' }}>EPS:</strong> {current.eps_name || 'No registrada'}</div>
                                <div><strong style={{ color: '#475569' }}>ARL:</strong> {current.arl_name || 'No registrada'}</div>
                                <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '5px' }}>
                                    <div style={{ fontWeight: 800, color: '#475569', fontSize: '8px' }}>CONTACTO DE EMERGENCIA</div>
                                    <div style={{ fontWeight: 900 }}>{current.emergency_contact_name || 'Talento Humano'}</div>
                                    <div style={{ fontWeight: 800, color: '#065F46' }}>{current.emergency_contact_phone || company.phone}</div>
                                </div>
                            </div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                            <div style={{ padding: '4px', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '6px' }}>
                                <QRCodeSVG value={qrPayload} size={86} level="M" />
                            </div>
                            <div style={{ fontSize: '7.2px', color: '#475569', textAlign: 'center', lineHeight: 1.25 }}>
                                Documento personal e intransferible · {company.name}<br />
                                Devolver a Talento Humano ({company.phone})
                            </div>
                        </div>
                    </div>
                </div>

                {/* Contenedor oculto para serialización SVG exacta de todos los items (1 o lote) */}
                <div style={{ position: 'absolute', left: '-9999px', top: '-9999px', visibility: 'hidden' }} aria-hidden="true">
                    {items.map((item, idx) => {
                        const val = item.qr_token || item.document_id || 'SIN-TOKEN';
                        return (
                            <React.Fragment key={`${item.document_id || idx}-${idx}`}>
                                <div ref={(el) => { frontQrRefs.current[idx] = el; }}>
                                    <QRCodeSVG value={val} size={68} level="M" />
                                </div>
                                <div ref={(el) => { backQrRefs.current[idx] = el; }}>
                                    <QRCodeSVG value={val} size={90} level="M" />
                                </div>
                            </React.Fragment>
                        );
                    })}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', borderTop: '1px solid #E2E8F0', paddingTop: '0.75rem' }}>
                    <button type="button" onClick={onClose} style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#0F172A', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}>Cancelar</button>
                    <button type="button" onClick={handlePrint} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer' }}>
                        <Printer size={15} /> {items.length > 1 ? `Imprimir Lote (${items.length})` : 'Imprimir Carnet CR80'}
                    </button>
                </div>
            </div>
        </div>
    );
}
