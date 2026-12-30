'use client';

import React from 'react';
import { FileText, Gift, ShieldAlert } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import Letterhead from '@/components/Letterhead';
import { buildRemissionItemSpecLine } from '@/lib/storefront/storefrontEngine';
import { isPendingReleaseStatus } from '@/lib/orders/dispatchSnapshot';
import {
    cleanAddress,
    cleanPhoneNumber,
    formatRemissionMoney,
    normalizeRemissionUnit,
    paginateRemissionItems,
    resolveOfficialRemissionMeta,
    type OfficialRemissionOrder,
    type OfficialRemissionProfile,
} from '@/lib/print/officialRemissionUtils';

export interface OfficialRemissionDocumentProps {
    order: OfficialRemissionOrder;
    clientProfileFallback?: OfficialRemissionProfile | null;
    mode: 'dock_duplicate' | 'b2b_single';
    espacioNum?: string | number;
    isWizardBatch?: boolean;
}

export default function OfficialRemissionDocument({
    order,
    clientProfileFallback = null,
    mode,
    espacioNum,
    isWizardBatch = false,
}: OfficialRemissionDocumentProps) {
    const meta = resolveOfficialRemissionMeta(order, clientProfileFallback);
    const {
        orderNum,
        invoiceNumber,
        prof,
        b2cGift,
        parentName,
        branchName,
        corpGiftRecipient,
        isReposicion,
        isObsequio,
        isUnpricedOffAgreement,
        isOffAgreementRemission,
        isZeroCostDoc,
        isInvoiceRequired,
        withPrices,
        isClientInLb,
        parentSeq,
        items,
        itemsCount,
        subtotal,
        discountPct,
        discountAmount,
        taxAmount,
        finalPrintTotal,
        creditNotes,
        creditNoteTotal,
        netTotal,
        crateBalance,
        procurementRefs,
        paymentSeal,
        deliverySlotInfo,
    } = meta;

    const remissionPages = paginateRemissionItems(items);
    const copies =
        mode === 'dock_duplicate'
            ? [
                  { copyType: 'ORIGINAL - CLIENTE', isCopy: false },
                  { copyType: 'COPIA - TRANSPORTADOR / CONTABILIDAD', isCopy: true },
              ]
            : [{ copyType: 'ORIGINAL - CLIENTE', isCopy: false }];

    const qrBaseUrl =
        typeof window !== 'undefined' &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1'
            ? window.location.origin
            : process.env.NEXT_PUBLIC_SITE_URL || 'https://frufresco-liard.vercel.app';

    const deliveryDateDisplay = order.delivery_date || order.effective_date || '';
    const resolvedAddress = cleanAddress(order.shipping_address || prof?.address);
    const resolvedPhone =
        cleanPhoneNumber(
            b2cGift.isB2CGift
                ? b2cGift.recipientPhone || prof?.contact_phone || prof?.phone
                : prof?.contact_phone || prof?.phone
        ) || 'Sin registrar';

    const folios = (
        <>
            {copies.map((copyInfo, copyIdx) =>
                remissionPages.map((pageItems, pageIdx) => {
                    const isLastPage = pageIdx === remissionPages.length - 1;
                    const pageSubtitle = b2cGift.isB2CGift
                        ? `DE PARTE DE (REMITENTE): ${b2cGift.senderName.toUpperCase()} · PARA: ${b2cGift.recipientName.toUpperCase()}${remissionPages.length > 1 ? ` · PÁG. ${pageIdx + 1} DE ${remissionPages.length}` : ''}`
                        : isObsequio
                          ? `DESTINATARIO: ${corpGiftRecipient.toUpperCase()}${remissionPages.length > 1 ? ` · PÁG. ${pageIdx + 1} DE ${remissionPages.length}` : ''}`
                          : `CLIENTE: ${parentName.toUpperCase()}${remissionPages.length > 1 ? ` · PÁG. ${pageIdx + 1} DE ${remissionPages.length}` : ''}`;

                    return (
                        <Letterhead
                            key={`remission-${order.id}-copy-${copyIdx}-page-${pageIdx}`}
                            title={
                                isReposicion
                                    ? `REPOSICIÓN DE GARANTÍA #${orderNum}`
                                    : isObsequio
                                      ? `REMISIÓN DE OBSEQUIO #${orderNum}`
                                      : isInvoiceRequired
                                        ? `GUÍA DE ENTREGA / CONTINGENCIA #${orderNum}`
                                        : !withPrices
                                          ? `REMISIÓN A CIEGAS #${orderNum}`
                                          : `REMISIÓN #${orderNum}`
                            }
                            subtitle={pageSubtitle}
                            date={deliveryDateDisplay}
                            reference={mode === 'b2b_single' && invoiceNumber ? invoiceNumber : undefined}
                            badge={
                                copyInfo.isCopy
                                    ? 'COPIA - ARCHIVO'
                                    : isInvoiceRequired
                                      ? 'ORIGINAL - FACTURA IMPRESA (FAC-IMP)'
                                      : copyInfo.copyType
                            }
                            badgeVariant={copyInfo.isCopy ? 'light' : isInvoiceRequired ? 'amber' : 'dark'}
                            espacioNum={mode === 'dock_duplicate' ? espacioNum : undefined}
                            className={mode === 'dock_duplicate' ? 'page-break' : isLastPage ? '' : 'page-break'}
                            paperSize="letter"
                            showWatermark={false}
                        >
                            {/* Banner Poka-Yoke de Contingencia para Cliente con Factura Impresa DIAN */}
                            {isInvoiceRequired && (
                                <div
                                    style={{
                                        backgroundColor: '#EFF6FF',
                                        border: '1.2px solid #3B82F6',
                                        padding: '3px 8px',
                                        borderRadius: '4px',
                                        marginBottom: '4px',
                                        fontSize: '6.8pt',
                                        color: '#1E40AF',
                                        fontWeight: 'bold',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                    }}
                                >
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                        <FileText size={11} /> CONTROL DE ENTREGA / CONTINGENCIA: Pedido amparado bajo Factura DIAN física expedida en World Office. Documento oficial de soporte para firma y verificación en muelle.
                                    </span>
                                    <span style={{ backgroundColor: '#DBEAFE', color: '#1E40AF', padding: '1px 5px', borderRadius: '3px', fontSize: '6.2pt' }}>
                                        CLIENTE FAC-IMP
                                    </span>
                                </div>
                            )}

                            {/* Poka-Yoke Banner Reposición si aplica */}
                            {isReposicion && (
                                <div
                                    style={{
                                        backgroundColor: '#FEF2F2',
                                        border: '1.2px solid #EF4444',
                                        padding: '3px 8px',
                                        borderRadius: '4px',
                                        marginBottom: '4px',
                                        fontSize: '6.8pt',
                                        color: '#991B1B',
                                        fontWeight: 'bold',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                    }}
                                >
                                    <span>REPOSICIÓN DE GARANTÍA ($0 COP — SIN COBRO AL CLIENTE): Los productos de este documento corresponden a garantía de calidad autorizada.</span>
                                    {parentSeq && <span style={{ color: '#B91C1C', fontWeight: 900 }}>PEDIDO HIJO DE #{parentSeq} (AMPARA GARANTÍA)</span>}
                                </div>
                            )}

                            {/* Sello Anti-Ctrl+P para pedidos sin lanzar (solo Muelle/Contingencia, Escenario 665) */}
                            {mode === 'dock_duplicate' && !isWizardBatch && isPendingReleaseStatus(order.status) && (
                                <div
                                    style={{
                                        backgroundColor: '#FEF2F2',
                                        border: '2px dashed #DC2626',
                                        color: '#991B1B',
                                        padding: '4px 9px',
                                        borderRadius: '4px',
                                        marginBottom: '4px',
                                        fontSize: '7.5pt',
                                        fontWeight: 900,
                                        textAlign: 'center',
                                        letterSpacing: '0.03em',
                                        WebkitPrintColorAdjust: 'exact',
                                        printColorAdjust: 'exact',
                                    }}
                                >
                                    BORRADOR — PENDIENTE DE APROBACIÓN (NO DESPACHAR)
                                </div>
                            )}

                            {/* Banner Remisión Fuera de Acuerdo ($0 Pendiente de Liquidación Comercial) */}
                            {isOffAgreementRemission && (
                                <div
                                    style={{
                                        backgroundColor: '#FFFBEB',
                                        border: '1.2px solid #F59E0B',
                                        padding: '3px 8px',
                                        borderRadius: '4px',
                                        marginBottom: '4px',
                                        fontSize: '6.8pt',
                                        color: '#92400E',
                                        fontWeight: 'bold',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                    }}
                                >
                                    <span>
                                        REMISIÓN DE PRODUCTOS ADICIONALES FUERA DE ACUERDO COMERCIAL (
                                        {isUnpricedOffAgreement ? 'Valor en liquidación comercial post-entrega' : 'Tarifa comercial asignada'}).
                                    </span>
                                    {parentSeq && <span style={{ color: '#B45309' }}>Anexo al Pedido #{parentSeq}</span>}
                                </div>
                            )}

                            {/* Banner Amable de Entrega para Remisión Obsequio */}
                            {isObsequio && (
                                <div
                                    style={{
                                        backgroundColor: '#FAF5FF',
                                        border: '1.2px solid #A855F7',
                                        padding: '4px 9px',
                                        borderRadius: '4px',
                                        marginBottom: '4px',
                                        fontSize: '6.9pt',
                                        color: '#581C87',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        gap: '8px',
                                    }}
                                >
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                        <Gift size={12} color="#6B21A8" style={{ flexShrink: 0 }} />
                                        {b2cGift.isB2CGift ? (
                                            <span>
                                                <strong>DETALLE ESPECIAL FRUFRESCO:</strong> Has recibido un obsequio especial enviado por{' '}
                                                <strong>{b2cGift.senderName}</strong>. Disfruta de la frescura del campo seleccionada especialmente para ti. Entrega prepagada sin ningún cobro al recibir ($ 0).
                                            </span>
                                        ) : (
                                            <span>
                                                <strong>DETALLE ESPECIAL FRUFRESCO:</strong> Disfrute de la frescura del campo seleccionada especialmente para usted. Esta entrega es un obsequio de cortesía de Investments Cortés S.A.S. y no genera ningún cobro ($0 COP).
                                            </span>
                                        )}
                                    </span>
                                    <span
                                        style={{
                                            backgroundColor: '#F3E8FF',
                                            color: '#6B21A8',
                                            border: '1px solid #D8B4FE',
                                            padding: '1px 6px',
                                            borderRadius: '3px',
                                            fontWeight: 800,
                                            fontSize: '6.2pt',
                                            whiteSpace: 'nowrap',
                                        }}
                                    >
                                        {b2cGift.isB2CGift ? 'OBSEQUIO $ 0' : 'CORTESÍA $0'}
                                    </span>
                                </div>
                            )}

                            {/* Poka-Yoke Banner Venta Empleado Nómina (NO COBRAR EN PUERTA) */}
                            {order.payment_method === 'payroll_deduction' && (
                                <div
                                    style={{
                                        backgroundColor: '#FEF2F2',
                                        border: '1.5px solid #DC2626',
                                        padding: '4px 9px',
                                        borderRadius: '4px',
                                        marginBottom: '4px',
                                        fontSize: '7.2pt',
                                        color: '#991B1B',
                                        fontWeight: 900,
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                    }}
                                >
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                        <ShieldAlert size={11} /> ATENCIÓN TRANSPORTADOR: NO COBRAR EN PUERTA — VENTA EMPLEADO DEDUCCIÓN NÓMINA PRE-AUTORIZADA.
                                    </span>
                                    <span style={{ backgroundColor: '#DC2626', color: '#FFFFFF', padding: '1px 6px', borderRadius: '3px', fontSize: '6.2pt' }}>
                                        PAGO POR NÓMINA ($0 EN ENTREGA)
                                    </span>
                                </div>
                            )}

                            {/* Escenario 519: Sello Alto Contraste POR COBRAR — CONTRA ENTREGA / PAGADO ONLINE */}
                            {paymentSeal.showPorCobrar && (
                                <div
                                    style={{
                                        backgroundColor: '#FFFBEB',
                                        border: '2px solid #0F172A',
                                        padding: '5px 9px',
                                        borderRadius: '4px',
                                        marginBottom: '4px',
                                        fontSize: '7.6pt',
                                        color: '#0F172A',
                                        fontWeight: 900,
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        gap: '8px',
                                        flexWrap: 'wrap',
                                    }}
                                >
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                        <ShieldAlert size={12} /> PEDIDO POR COBRAR — CONTRA ENTREGA · RECAUDAR EN PUERTA: ${(order.total || subtotal).toLocaleString('es-CO')}
                                    </span>
                                    <span style={{ border: '1px solid #0F172A', backgroundColor: '#FFFFFF', padding: '1px 7px', borderRadius: '3px', fontSize: '6.6pt', fontWeight: 800 }}>
                                        [ ] Efectivo &nbsp;&nbsp; [ ] Transferencia / Nequi / Daviplata
                                    </span>
                                </div>
                            )}
                            {paymentSeal.showPagadoOnline && (
                                <div
                                    style={{
                                        backgroundColor: '#F0FDF4',
                                        border: '1.5px solid #166534',
                                        padding: '4px 9px',
                                        borderRadius: '4px',
                                        marginBottom: '4px',
                                        fontSize: '7.2pt',
                                        color: '#14532D',
                                        fontWeight: 900,
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                    }}
                                >
                                    <span>PAGADO ONLINE — NO COBRAR EN PUERTA</span>
                                    <span style={{ backgroundColor: '#166534', color: '#FFFFFF', padding: '1px 6px', borderRadius: '3px', fontSize: '6.2pt' }}>
                                        PAGO VERIFICADO
                                    </span>
                                </div>
                            )}

                            {/* Client & Route Micro-Grid */}
                            <div
                                style={{
                                    display: 'grid',
                                    gridTemplateColumns: '1.3fr 1fr',
                                    gap: pageItems.length >= 38 ? '6px' : '8px',
                                    backgroundColor: '#F8FAFC',
                                    padding: pageItems.length >= 38 ? '2.5px 6px' : '4px 8px',
                                    border: '1px solid #CBD5E1',
                                    borderRadius: '4px',
                                    fontSize: pageItems.length >= 38 ? '6.5pt' : '7pt',
                                    marginBottom: pageItems.length >= 38 ? '3px' : '5px',
                                }}
                            >
                                <div>
                                    {b2cGift.isB2CGift ? (
                                        <>
                                            <div style={{ lineHeight: 1.3 }}>
                                                <strong style={{ color: '#0F172A' }}>DESTINATARIO (RECIBE):</strong> {b2cGift.recipientName}
                                            </div>
                                            <div style={{ lineHeight: 1.3 }}>
                                                <strong style={{ color: '#0F172A' }}>DE PARTE DE (OBSEQUIA):</strong> {b2cGift.senderName}
                                            </div>
                                            <div style={{ lineHeight: 1.3 }}>
                                                <strong style={{ color: '#0F172A' }}>DIRECCIÓN:</strong> {resolvedAddress}
                                            </div>
                                            <div style={{ lineHeight: 1.3 }}>
                                                <strong style={{ color: '#0F172A' }}>TELÉFONO DESTINATARIO:</strong> {resolvedPhone}
                                            </div>
                                        </>
                                    ) : (
                                        <>
                                            <div style={{ lineHeight: 1.3 }}>
                                                <strong style={{ color: '#0F172A' }}>{isObsequio ? 'DESTINATARIO:' : 'SUCURSAL:'}</strong>{' '}
                                                {isObsequio ? corpGiftRecipient : branchName}
                                            </div>
                                            <div style={{ lineHeight: 1.3 }}>
                                                <strong style={{ color: '#0F172A' }}>NIT / C.C.:</strong> {prof?.nit || 'N/A'}
                                            </div>
                                            <div style={{ lineHeight: 1.3 }}>
                                                <strong style={{ color: '#0F172A' }}>DIRECCIÓN:</strong> {resolvedAddress}
                                            </div>
                                            <div style={{ lineHeight: 1.3 }}>
                                                <strong style={{ color: '#0F172A' }}>TELÉFONO:</strong> {resolvedPhone}
                                            </div>
                                        </>
                                    )}
                                </div>
                                <div>
                                    <div style={{ lineHeight: 1.3 }}>
                                        <strong style={{ color: '#0F172A' }}>FECHA DESPACHO:</strong> {deliveryDateDisplay}
                                    </div>
                                    <div style={{ lineHeight: 1.3 }}>
                                        <strong style={{ color: '#0F172A' }}>FRANJA HORARIA:</strong> {deliverySlotInfo.slot}
                                    </div>
                                    <div style={{ lineHeight: 1.3 }}>
                                        <strong style={{ color: '#0F172A' }}>LÍNEAS DE PEDIDO:</strong> {itemsCount} productos solicitados
                                    </div>
                                    {procurementRefs.status !== 'none' && (
                                        <div style={{ lineHeight: 1.3, color: '#065F46' }}>
                                            <strong style={{ color: '#0F172A' }}>
                                                {procurementRefs.status === 'oc_formalizada' ? 'ORDEN DE COMPRA (OC):' : 'SOLPED (PROVISIONAL):'}
                                            </strong>{' '}
                                            <span style={{ fontWeight: 'bold' }}>
                                                {procurementRefs.purchaseOrderNumber || procurementRefs.solpedNumber}
                                            </span>
                                            {procurementRefs.status === 'oc_formalizada' && procurementRefs.solpedNumber && (
                                                <span style={{ fontSize: '6.2pt', color: '#64748B', marginLeft: '4px' }}>
                                                    (SOLPED: {procurementRefs.solpedNumber})
                                                </span>
                                            )}
                                        </div>
                                    )}
                                    {(b2cGift.isB2CGift ? b2cGift.cleanNote : order.special_notes) && (
                                        <div style={{ lineHeight: 1.3, color: '#0369A1' }}>
                                            <strong style={{ color: '#0F172A' }}>OBSERVACIÓN:</strong>{' '}
                                            {b2cGift.isB2CGift ? b2cGift.cleanNote : order.special_notes}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Products Table — Tipografía Única Institucional y Simetría Editorial */}
                            {(() => {
                                const rowPad = '1.8px 3.5px';
                                const prodPad = '1.8px 4px';
                                const thPad = '2.5px 3px';
                                const thFontSize = '7.2pt';
                                const prodFontSize = '7.5pt';
                                const bodyFontSize = '7.4pt';
                                const smallFontSize = '6.8pt';
                                const lineH = 1.15;
                                const receiveBoxH = '11px';
                                const checkBoxSize = '10px';

                                return (
                                    <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '2px', marginBottom: '3px' }}>
                                        <thead>
                                            <tr>
                                                <th style={{ width: '3.5%', textAlign: 'center', fontSize: thFontSize, padding: thPad }}>#</th>
                                                <th style={{ width: withPrices ? '31%' : '52%', fontSize: thFontSize, padding: thPad }}>DESCRIPCIÓN DEL PRODUCTO</th>
                                                <th style={{ width: withPrices ? '7.5%' : '12%', textAlign: 'right', fontSize: thFontSize, padding: thPad }}>CANT.</th>
                                                <th style={{ width: withPrices ? '6%' : '9%', textAlign: 'center', fontSize: thFontSize, padding: thPad }}>UM</th>
                                                {withPrices && (
                                                    <>
                                                        <th style={{ width: '10%', textAlign: 'right', fontSize: thFontSize, padding: thPad }}>VALOR/UM</th>
                                                        <th style={{ width: '10%', textAlign: 'center', fontSize: thFontSize, padding: thPad }}>IVA</th>
                                                        <th style={{ width: '11%', textAlign: 'right', fontSize: thFontSize, padding: thPad }}>TOTAL</th>
                                                    </>
                                                )}
                                                <th
                                                    style={{
                                                        width: withPrices ? '14%' : '16%',
                                                        textAlign: 'center',
                                                        backgroundColor: '#1E293B',
                                                        color: '#FFFFFF',
                                                        fontSize: thFontSize,
                                                        padding: thPad,
                                                    }}
                                                >
                                                    CANTIDAD RECIBIDA
                                                </th>
                                                <th style={{ width: withPrices ? '7%' : '7.5%', textAlign: 'center', fontSize: thFontSize, padding: thPad }}>[]</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {pageItems.map((itm, itemIdx) => {
                                                const previousPagesOffset = remissionPages
                                                    .slice(0, pageIdx)
                                                    .reduce((acc, p) => acc + p.length, 0);
                                                const globalIdx = previousPagesOffset + itemIdx + 1;
                                                const pName = itm.products?.name || itm.nickname || 'Producto';
                                                const accId = itm.products?.accounting_id;
                                                const unit = normalizeRemissionUnit(itm.unit || itm.products?.unit_of_measure || 'Kg');
                                                const qty = Number(itm.quantity || 0);
                                                const price = isZeroCostDoc ? 0 : Number(itm.unit_price || 0);

                                                const isKgUnit = unit === 'Kg';
                                                const displayUnit = isClientInLb && isKgUnit ? 'Lb' : unit;
                                                const displayQty = isClientInLb && isKgUnit ? qty * 2 : qty;
                                                const displayPrice = isClientInLb && isKgUnit && price > 0 ? price / 2 : price;

                                                const lineSubtotal = qty * price;
                                                const ivaPct = isZeroCostDoc ? 0 : Number(itm.products?.iva_rate || 0);
                                                const ivaVal = lineSubtotal * (ivaPct / 100);
                                                const lineTotal = lineSubtotal + ivaVal;
                                                const bg = itemIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
                                                const itemSpecLine = buildRemissionItemSpecLine(itm);

                                                return (
                                                    <tr key={itm.id || globalIdx} style={{ backgroundColor: bg }}>
                                                        <td style={{ textAlign: 'center', fontSize: smallFontSize, color: '#64748B', fontWeight: 'bold', padding: rowPad, lineHeight: lineH }}>
                                                            {globalIdx}
                                                        </td>
                                                        <td style={{ wordBreak: 'break-word', overflowWrap: 'break-word', padding: prodPad, lineHeight: lineH }}>
                                                            <div style={{ display: 'flex', alignItems: 'baseline', gap: '5px', flexWrap: 'wrap' }}>
                                                                {accId !== undefined && accId !== null && String(accId).trim() !== '' && (
                                                                    <span
                                                                        style={{
                                                                            fontSize: smallFontSize,
                                                                            color: '#475569',
                                                                            fontWeight: '700',
                                                                            fontFamily: 'monospace',
                                                                            letterSpacing: '0.02em',
                                                                            userSelect: 'none',
                                                                        }}
                                                                    >
                                                                        #{accId}
                                                                    </span>
                                                                )}
                                                                <strong style={{ fontSize: prodFontSize, color: '#0F172A', lineHeight: lineH }}>
                                                                    {pName}
                                                                </strong>
                                                            </div>
                                                            {itemSpecLine && (
                                                                <div style={{ fontSize: smallFontSize, color: '#334155', fontWeight: 600, marginTop: '1px', lineHeight: 1.15 }}>
                                                                    {itemSpecLine}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'right', fontWeight: 'bold', fontSize: bodyFontSize, color: '#0F172A', fontVariantNumeric: 'tabular-nums', padding: rowPad, lineHeight: lineH }}>
                                                            {displayQty.toLocaleString('es-CO')}
                                                        </td>
                                                        <td style={{ textAlign: 'center', fontSize: smallFontSize, fontWeight: '600', color: '#334155', padding: rowPad, lineHeight: lineH }}>
                                                            {displayUnit}
                                                        </td>
                                                        {withPrices && (
                                                            <>
                                                                <td style={{ textAlign: 'right', fontSize: bodyFontSize, fontVariantNumeric: 'tabular-nums', color: '#334155', padding: rowPad, lineHeight: lineH }}>
                                                                    {displayPrice > 0 ? formatRemissionMoney(displayPrice) : formatRemissionMoney(0)}
                                                                </td>
                                                                <td style={{ textAlign: 'center', fontSize: smallFontSize, fontVariantNumeric: 'tabular-nums', color: ivaPct > 0 ? '#0D7A57' : '#64748B', padding: rowPad, lineHeight: lineH }}>
                                                                    {ivaPct > 0 ? `${ivaPct}%` : '0%'}
                                                                </td>
                                                                <td style={{ textAlign: 'right', fontWeight: 'bold', fontSize: bodyFontSize, fontVariantNumeric: 'tabular-nums', color: '#0F172A', padding: rowPad, lineHeight: lineH }}>
                                                                    {lineTotal > 0 ? formatRemissionMoney(lineTotal) : formatRemissionMoney(0)}
                                                                </td>
                                                            </>
                                                        )}
                                                        <td style={{ textAlign: 'center', borderLeft: '1px solid #CBD5E1', borderRight: '1px solid #CBD5E1', fontWeight: 'bold', backgroundColor: '#FFFFFF', verticalAlign: 'middle', padding: '1px 3px', lineHeight: lineH }}>
                                                            <div style={{ borderBottom: '1px dashed #94A3B8', height: receiveBoxH }}></div>
                                                        </td>
                                                        <td style={{ textAlign: 'center', verticalAlign: 'middle', padding: '1px 2px', lineHeight: lineH }}>
                                                            <div
                                                                style={{
                                                                    width: checkBoxSize,
                                                                    height: checkBoxSize,
                                                                    border: '1.1px solid #64748B',
                                                                    borderRadius: '2px',
                                                                    margin: '0 auto',
                                                                    backgroundColor: '#FFFFFF',
                                                                }}
                                                            ></div>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                );
                            })()}

                            {/* Subfooter de continuidad o bloque de totales y firmas al final */}
                            {!isLastPage ? (
                                <div style={{ marginTop: '6px', textAlign: 'right', fontSize: '7pt', fontWeight: '700', color: '#64748B', paddingTop: '2px' }}>
                                    Continúa en la siguiente página... (Pág. {pageIdx + 1} de {remissionPages.length})
                                </div>
                            ) : (
                                <div style={{ marginTop: '8px', paddingTop: '3px' }}>
                                    {/* Summary & Canastillas Control Compact */}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'stretch', marginBottom: '3px', gap: '8px' }}>
                                        <div style={{ flex: 1, fontSize: '6.4pt', color: '#334155', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1px', gap: '6px', flexWrap: 'wrap' }}>
                                                    <div style={{ fontWeight: 'bold', color: '#0F172A', fontSize: '6.8pt' }}>Control de Canastillas Plásticas:</div>
                                                    {crateBalance > 0 && (
                                                        <div
                                                            style={{
                                                                fontSize: '6.2pt',
                                                                color: '#0369A1',
                                                                fontWeight: '700',
                                                                backgroundColor: '#F0F9FF',
                                                                border: '1px solid #BAE6FD',
                                                                borderRadius: '3px',
                                                                padding: '1px 5px',
                                                                whiteSpace: 'nowrap',
                                                            }}
                                                        >
                                                            Tienes en este momento <strong style={{ color: '#0284C7', fontSize: '6.8pt' }}>{crateBalance}</strong> canastillas de FruFresco
                                                        </div>
                                                    )}
                                                </div>
                                                <div style={{ display: 'flex', gap: '10px', border: '1px dashed #94A3B8', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#F8FAFC' }}>
                                                    <div>
                                                        Entregadas: <strong style={{ fontSize: '7.2pt', color: '#0F172A' }}>[ _____ ]</strong>
                                                    </div>
                                                    <div>
                                                        Recogidas / Devueltas: <strong style={{ fontSize: '7.2pt', color: '#0F172A' }}>[ _____ ]</strong>
                                                    </div>
                                                </div>
                                            </div>
                                            <div style={{ marginTop: '1px', fontSize: '5.5pt', color: '#64748B', lineHeight: 1.05 }}>
                                                * Activos en comodato propiedad exclusiva de FruFresco. Retorne al conductor igual cantidad recibida.
                                            </div>
                                        </div>

                                        {!withPrices ? (
                                            <div style={{ width: '205px', backgroundColor: '#F8FAFC', padding: '6px 8px', border: '1px solid #CBD5E1', borderRadius: '4px', fontSize: '6.4pt', textAlign: 'center', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '3px' }}>
                                                <div style={{ fontWeight: '900', color: '#0F172A', letterSpacing: '0.02em', fontSize: '7pt' }}>
                                                    ENTREGA A CIEGAS (REM-S/S)
                                                </div>
                                                <div style={{ color: '#64748B', fontSize: '5.6pt', lineHeight: 1.15 }}>
                                                    Cantidades físicas para control de recibo. Tarifas reservadas según acuerdo comercial.
                                                </div>
                                            </div>
                                        ) : (
                                            <div style={{ width: '205px', backgroundColor: '#F8FAFC', padding: '3px 6px', border: '1px solid #CBD5E1', borderRadius: '4px', fontSize: '6.6pt' }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1px' }}>
                                                    <span style={{ color: '#475569' }}>{discountPct > 0 ? 'Subtotal Bruto:' : 'Subtotal:'}</span>
                                                    <span style={{ fontWeight: 'bold', fontVariantNumeric: 'tabular-nums', color: '#0F172A' }}>
                                                        {isZeroCostDoc ? formatRemissionMoney(0) : formatRemissionMoney(subtotal)}
                                                    </span>
                                                </div>
                                                {discountPct > 0 && !isZeroCostDoc && (
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1px' }}>
                                                        <span style={{ color: '#059669', fontWeight: 'bold' }}>Dto. Acuerdo (-{discountPct}%):</span>
                                                        <span style={{ fontVariantNumeric: 'tabular-nums', color: '#059669', fontWeight: 'bold' }}>
                                                            -{formatRemissionMoney(discountAmount)}
                                                        </span>
                                                    </div>
                                                )}
                                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1px' }}>
                                                    <span style={{ color: '#475569' }}>IVA (0% / Excluido):</span>
                                                    <span style={{ fontVariantNumeric: 'tabular-nums', color: '#475569' }}>
                                                        {isZeroCostDoc ? formatRemissionMoney(0) : formatRemissionMoney(taxAmount)}
                                                    </span>
                                                </div>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1.5px solid #0F172A', paddingTop: '1px', fontSize: '7.8pt', fontWeight: '900' }}>
                                                    <span style={{ color: '#0F172A' }}>TOTAL:</span>
                                                    <span style={{ color: '#0D7A57', fontVariantNumeric: 'tabular-nums' }}>
                                                        {formatRemissionMoney(finalPrintTotal)}
                                                    </span>
                                                </div>
                                                {mode === 'b2b_single' && !isZeroCostDoc && creditNoteTotal > 0 && (
                                                    <>
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px', fontSize: '6.4pt', color: '#991B1B' }}>
                                                            <span>
                                                                Notas Crédito
                                                                {creditNotes.length > 0 && creditNotes.some((c) => c.number)
                                                                    ? ` (${creditNotes.map((c) => c.number).filter(Boolean).join(', ')})`
                                                                    : ''}
                                                                :
                                                            </span>
                                                            <span style={{ fontWeight: '800', fontVariantNumeric: 'tabular-nums' }}>
                                                                -{formatRemissionMoney(creditNoteTotal)}
                                                            </span>
                                                        </div>
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #CBD5E1', marginTop: '2px', paddingTop: '1px', fontSize: '7.8pt', fontWeight: '900' }}>
                                                            <span style={{ color: '#0F172A' }}>TOTAL NETO:</span>
                                                            <span style={{ color: '#0D7A57', fontVariantNumeric: 'tabular-nums' }}>
                                                                {formatRemissionMoney(netTotal)}
                                                            </span>
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* Signatures Block Compact at Bottom con QR Vectorial de Radicación */}
                                    <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.95fr auto', gap: '8px', border: '1px solid #CBD5E1', padding: '3px 6px', borderRadius: '4px', fontSize: '6.2pt', alignItems: 'center' }}>
                                        <div>
                                            <div style={{ fontWeight: '900', color: '#0F172A', marginBottom: '1px', fontSize: '6.4pt' }}>
                                                FIRMA Y CÉDULA DE QUIEN RECIBE A CONFORMIDAD:
                                            </div>
                                            <div style={{ marginTop: '8px', borderBottom: '1px solid #0F172A', width: '85%' }}></div>
                                            <div style={{ marginTop: '1.5px', color: '#334155' }}>Nombre Legible: ____________________________________</div>
                                            <div style={{ marginTop: '1px', color: '#334155' }}>C.C. / Cargo: _______________________________________</div>
                                        </div>
                                        <div>
                                            <div style={{ fontWeight: '900', color: '#0F172A', marginBottom: '1px', fontSize: '6.4pt' }}>
                                                SELLO / NOVEDADES EN SITIO:
                                            </div>
                                            <div style={{ height: '26px', border: '1px dashed #CBD5E1', borderRadius: '3px', padding: '2px', color: '#94A3B8', fontSize: '5.4pt', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
                                                Sello húmedo del establecimiento o relación de devoluciones/faltantes firmados.
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', borderLeft: '1px dashed #CBD5E1', paddingLeft: '8px', textAlign: 'center' }}>
                                            <div style={{ fontWeight: '800', color: '#0D7A57', fontSize: '5.6pt', marginBottom: '1.5px', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
                                                Garantía & PQRS
                                            </div>
                                            <div style={{ backgroundColor: '#FFFFFF', padding: '1.5px', borderRadius: '3px', border: '1px solid #E2E8F0', display: 'inline-flex' }}>
                                                <QRCodeSVG value={`${qrBaseUrl}/pqrs?order_id=${order.id}`} size={48} level="M" />
                                            </div>
                                            <div style={{ fontSize: '4.4pt', color: '#64748B', marginTop: '1px', maxWidth: '64px', lineHeight: 1.05, fontWeight: '500' }}>
                                                Escanea para radicar novedades
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </Letterhead>
                    );
                })
            )}
        </>
    );

    if (mode === 'dock_duplicate') {
        return <>{folios}</>;
    }

    return <div className="order-remission-group">{folios}</div>;
}
