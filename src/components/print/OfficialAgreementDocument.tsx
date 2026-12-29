'use client';

import React from 'react';
import Letterhead from '@/components/Letterhead';
import { FRUFRESCO_LEGAL_NAME } from '@/lib/constants';
import { formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import { formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';
import {
    filterAndNormalizeAgreementItems,
    mapLifecycleToneToLetterheadBadge,
    parseAgreementSnapshotName,
    resolveAgreementLifecycle,
    type B2BClientBillingMeta,
} from '@/lib/b2b/b2bAgreementUtils';
import { ShieldCheck } from 'lucide-react';

export interface OfficialAgreementDocumentProps {
    agreement: any;
    clientProfile?: any | null;
    todayBogota?: string;
    isMasterAgreement?: boolean;
    clientBillingMeta?: B2BClientBillingMeta | null;
}

export default function OfficialAgreementDocument({
    agreement,
    clientProfile = null,
    todayBogota,
    isMasterAgreement = false,
    clientBillingMeta = null,
}: OfficialAgreementDocumentProps) {
    if (!agreement) return null;

    const effectiveToday = todayBogota || getBogotaDateString();
    const lifecycle = resolveAgreementLifecycle(agreement, effectiveToday);
    const badgeVariant = mapLifecycleToneToLetterheadBadge(lifecycle.tone);

    const profileDiscount =
        clientBillingMeta?.agreementDiscountPct ??
        clientProfile?.logistics_data?.agreement_discount_pct ??
        null;

    const { cleanName, commercialDiscountPct } = parseAgreementSnapshotName(
        agreement.model_snapshot_name || agreement.pricing_models?.name,
        profileDiscount
    );

    const billingWeightUnit: 'lb' | 'kg' =
        clientBillingMeta?.billingWeightUnit ||
        (String(clientProfile?.logistics_data?.billing_weight_unit || '').toLowerCase() === 'lb' ? 'lb' : 'kg');

    const normalizedItems = filterAndNormalizeAgreementItems(agreement.quote_items || []);
    const showIvaColumn = normalizedItems.some((it) => it.iva_rate > 0);

    const createdDate = agreement.created_at
        ? formatBogotaDate(agreement.created_at, { day: 'numeric', month: 'long', year: 'numeric' }, 'Fecha N/A')
        : 'Fecha N/A';

    const startDateStr = agreement.start_date
        ? formatBogotaDate(agreement.start_date, { day: 'numeric', month: 'long', year: 'numeric' }, '')
        : '';

    const validUntilDate = agreement.valid_until
        ? formatBogotaDate(agreement.valid_until, { day: 'numeric', month: 'long', year: 'numeric' }, 'Renovación Automática')
        : 'Renovación Automática';

    const refCode = agreement.quote_number
        ? `ACU-${agreement.quote_number}`
        : `ACU-${String(agreement.id || '').substring(0, 8).toUpperCase()}`;

    const clientName =
        clientProfile?.company_name ||
        agreement.client_name ||
        (isMasterAgreement ? 'Tarifario Maestro Institucional' : 'Cliente Institucional');

    return (
        <div className="agreement-document-group">
            <Letterhead
                title="ACUERDO COMERCIAL INSTITUCIONAL"
                date={createdDate}
                reference={refCode}
                badge={lifecycle.label}
                badgeVariant={badgeVariant}
            >
                {/* Bloque de metadatos en 2 columnas */}
                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: '1.15fr 1fr',
                        gap: '1rem',
                        backgroundColor: '#F8FAFC',
                        padding: '0.85rem 1.05rem',
                        borderRadius: '10px',
                        border: '1px solid #E2E8F0',
                        marginBottom: '0.9rem',
                        breakInside: 'avoid',
                    }}
                >
                    <div>
                        <div style={{ fontSize: '0.66rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '2px' }}>
                            DATOS DEL CLIENTE B2B
                        </div>
                        <div style={{ fontSize: '0.96rem', fontWeight: 800, color: '#0F172A' }}>
                            {clientName}
                        </div>
                        {clientProfile?.nit && (
                            <div style={{ fontSize: '0.76rem', color: '#334155', fontWeight: 700, marginTop: '2px' }}>
                                NIT: {clientProfile.nit}
                            </div>
                        )}
                        {clientProfile?.address && (
                            <div style={{ fontSize: '0.75rem', color: '#475569', marginTop: '1px' }}>
                                Dirección: {clientProfile.address}
                            </div>
                        )}
                        {clientProfile?.contact_name && (
                            <div style={{ fontSize: '0.75rem', color: '#475569', marginTop: '1px' }}>
                                Contacto: {clientProfile.contact_name}
                            </div>
                        )}
                    </div>

                    <div>
                        <div style={{ fontSize: '0.66rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '2px' }}>
                            ESPECIFICACIONES DEL CONVENIO
                        </div>
                        <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#0D7A57' }}>
                            {cleanName}
                        </div>
                        {startDateStr && (
                            <div style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600, marginTop: '2px' }}>
                                Inicio: <strong>{startDateStr}</strong>
                            </div>
                        )}
                        <div style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600, marginTop: '1px' }}>
                            Vigencia: <strong>{validUntilDate}</strong>
                        </div>
                        <div style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600, marginTop: '1px' }}>
                            Portafolio activo: <strong>{normalizedItems.length} Insumos</strong>
                            {commercialDiscountPct !== null && commercialDiscountPct > 0 ? ` · Descuento comercial ${commercialDiscountPct}%` : ''}
                        </div>
                        {billingWeightUnit === 'lb' && (
                            <div style={{ fontSize: '0.72rem', color: '#065F46', fontWeight: 700, marginTop: '2px' }}>
                                Tarifación en Lb (1 Kg = 2 Lb)
                            </div>
                        )}
                    </div>
                </div>

                {/* Tabla formal de insumos activos */}
                <div style={{ marginBottom: '1rem' }}>
                    <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0F172A', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                        Portafolio de Insumos Pactados ({normalizedItems.length})
                    </div>

                    <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
                        <thead>
                            <tr>
                                <th style={{ width: '64px' }}>#ID</th>
                                <th>Producto / Insumo</th>
                                <th style={{ width: '110px' }}>Categoría</th>
                                <th className="text-center" style={{ width: '78px' }}>Unidad</th>
                                {showIvaColumn && (
                                    <th className="text-center" style={{ width: '62px' }}>IVA</th>
                                )}
                                <th className="text-right" style={{ width: '150px' }}>Precio Pactado</th>
                            </tr>
                        </thead>
                        <tbody>
                            {normalizedItems.map((it) => (
                                <tr key={it.id}>
                                    <td style={{ fontWeight: 700, color: '#475569', fontVariantNumeric: 'tabular-nums' }}>
                                        {it.accounting_id !== null && it.accounting_id !== undefined ? `#${it.accounting_id}` : '—'}
                                    </td>
                                    <td style={{ fontWeight: 700, color: '#0F172A' }}>{it.name}</td>
                                    <td style={{ color: '#475569', fontWeight: 600 }}>{it.categoryLabel}</td>
                                    <td className="text-center" style={{ color: '#334155', fontWeight: 600 }}>
                                        {it.unit}
                                    </td>
                                    {showIvaColumn && (
                                        <td className="text-center" style={{ color: '#334155', fontWeight: 600 }}>
                                            {it.iva_rate > 0 ? `${it.iva_rate}%` : '0%'}
                                        </td>
                                    )}
                                    <td className="text-right" style={{ fontWeight: 800, color: '#065F46', fontVariantNumeric: 'tabular-nums' }}>
                                        ${formatB2BPrice(it.unit_price)} <span style={{ fontSize: '0.68rem', color: '#475569', fontWeight: 600 }}>/ {it.unit}</span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {/* Condiciones */}
                <div
                    style={{
                        backgroundColor: '#F8FAFC',
                        border: '1px solid #E2E8F0',
                        borderLeft: '4px solid #0D7A57',
                        borderRadius: '6px',
                        padding: '0.75rem 1rem',
                        marginTop: '1rem',
                        breakInside: 'avoid',
                        pageBreakInside: 'avoid',
                    }}
                >
                    <div style={{ fontSize: '0.74rem', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <ShieldCheck size={14} color="#0D7A57" /> TÉRMINOS Y CONDICIONES DEL CONVENIO
                    </div>
                    <ul style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.74rem', color: '#334155', lineHeight: 1.45 }}>
                        <li>Las tarifas pactadas aplican automáticamente a los pedidos generados durante la vigencia del convenio en el Portal B2B FruFresco.</li>
                        <li>Los pedidos confirmados antes del horario de corte vigente se programan para despacho en la ventana logística acordada.</li>
                        <li>{FRUFRESCO_LEGAL_NAME} valida peso y calidad en muelle previo al despacho.</li>
                    </ul>
                </div>
            </Letterhead>
        </div>
    );
}
