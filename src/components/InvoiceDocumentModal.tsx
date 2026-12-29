'use client';

import React, { useRef } from 'react';
import Letterhead from './Letterhead';
import { X, Printer, FileText, Loader2 } from 'lucide-react';
import { printViaNewWindow } from '@/components/print';
import { formatBogotaDate } from '@/lib/dateUtils';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import { getDocumentKindBadge, type B2BDocumentKind } from '@/lib/b2b/b2bInvoiceStatus';

interface OrderItem {
    id?: string;
    product_id?: string;
    quantity: number;
    picked_quantity?: number | null;
    unit_price?: number;
    unit?: string;
    nickname?: string;
    variant_label?: string | null;
    products?: {
        id?: string;
        accounting_id?: number | string | null;
        name?: string;
        name_en?: string;
        unit_of_measure?: string;
        iva_rate?: number | null;
    };
}

interface InvoiceDocumentModalProps {
    isOpen: boolean;
    onClose: () => void;
    order: any | null;
    clientProfile: any | null;
    isLoadingDetail?: boolean;
}

export default function InvoiceDocumentModal({
    isOpen,
    onClose,
    order,
    clientProfile,
    isLoadingDetail = false,
}: InvoiceDocumentModalProps) {
    // Rules of Hooks: useRef siempre antes de cualquier return condicional
    const printDocRef = useRef<HTMLDivElement>(null);

    if (!isOpen || !order) return null;

    const orderDate = order.created_at
        ? formatBogotaDate(
              order.created_at,
              {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
              },
              'Fecha N/A'
          )
        : 'Fecha N/A';

    const deliveryDateStr = order.delivery_date
        ? formatBogotaDate(order.delivery_date, {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
          })
        : null;

    const friendlyRef = order.friendly_id || getFriendlyOrderId(order);
    const invoiceNumber = order.invoice_number ? String(order.invoice_number).trim() : null;
    const isUnpriced = Boolean(order.is_unpriced_off_agreement) || order.document_kind === 'remission_zero';

    const docHeading = invoiceNumber
        ? `FACTURA DE VENTA ${invoiceNumber}`
        : isUnpriced
          ? 'REMISIÓN $0 (PENDIENTE DE VALORIZACIÓN)'
          : 'REMISIÓN DE ENTREGA';

    const primaryDocCode = invoiceNumber ? `${invoiceNumber} · ${friendlyRef}` : friendlyRef;

    const items: OrderItem[] = Array.isArray(order.order_items) ? order.order_items : [];

    const formatPrice = (val: number | string | null | undefined): string => {
        const num = Math.round(Number(val) || 0);
        return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    };

    const formatQuantity = (val: number | string | null | undefined): string => {
        const num = Number(val) || 0;
        return num.toString().replace('.', ',');
    };

    const calculatedSubtotal = items.reduce((acc, item) => {
        const qty = Number(item.picked_quantity && Number(item.picked_quantity) > 0 ? item.picked_quantity : item.quantity || 0);
        const price = Number(item.unit_price || 0);
        return acc + qty * price;
    }, 0);

    const taxAmount = Math.max(0, Number(order.tax || 0));
    const subtotalDisplay = Number(order.subtotal || 0) > 0 ? Number(order.subtotal) : calculatedSubtotal;
    const grossTotal = Number(order.total || 0) > 0 ? Number(order.total) : subtotalDisplay + taxAmount;
    const creditNoteTotal = Math.max(0, Number(order.credit_note_total || 0));
    const creditNotesList: Array<{ number: string | null; amount: number; status: string }> = Array.isArray(
        order.credit_notes
    )
        ? order.credit_notes
        : [];
    const netTotal =
        order.net_total != null ? Math.max(0, Number(order.net_total)) : Math.max(0, grossTotal - creditNoteTotal);

    const handlePrint = () => {
        if (printDocRef.current) {
            printViaNewWindow({
                element: printDocRef.current,
                title: invoiceNumber ? `Factura_${invoiceNumber}_${friendlyRef}` : `Remision_${friendlyRef}`,
                paperSize: 'letter',
                orientation: 'portrait',
                margin: '1.0cm 1.2cm',
            });
        }
    };

    const resolvedDocKind: B2BDocumentKind =
        order.document_kind ||
        (invoiceNumber ? 'invoice' : isUnpriced ? 'remission_zero' : 'remission');
    const docBadge = getDocumentKindBadge(resolvedDocKind, 'es');
    const resolvedAddress = order.shipping_address || order.profile?.address || clientProfile?.address || '';
    const resolvedCompany =
        order.branch_name || order.profile?.company_name || clientProfile?.company_name || 'Cliente Institucional';
    const resolvedNit = order.profile?.nit || clientProfile?.nit || '';

    return (
        <div
            style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.75)',
                backdropFilter: 'blur(6px)',
                zIndex: 9999,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                overflowY: 'auto',
                padding: '1.5rem 1rem',
            }}
        >
            {/* Top Toolbar (Excluded from print) */}
            <div
                className="no-print"
                style={{
                    width: '100%',
                    maxWidth: '210mm',
                    backgroundColor: 'white',
                    padding: '0.85rem 1.25rem',
                    borderRadius: '16px',
                    marginBottom: '1rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    boxShadow: '0 10px 25px rgba(0,0,0,0.2)',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div
                        style={{
                            width: '36px',
                            height: '36px',
                            borderRadius: '10px',
                            backgroundColor: '#ECFDF5',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--primary)',
                        }}
                    >
                        <FileText size={20} strokeWidth={2.2} />
                    </div>
                    <div>
                        <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', color: '#0F172A' }}>
                            {invoiceNumber ? `Factura ${invoiceNumber}` : `Comprobante ${friendlyRef}`}
                        </h3>
                        <p style={{ margin: 0, fontSize: '0.75rem', color: '#475569', fontWeight: '600' }}>
                            {resolvedCompany}
                        </p>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <button
                        onClick={handlePrint}
                        disabled={isLoadingDetail && items.length === 0}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            backgroundColor: 'var(--primary)',
                            color: 'white',
                            border: 'none',
                            padding: '0.55rem 1.25rem',
                            borderRadius: '10px',
                            fontWeight: '800',
                            fontSize: '0.85rem',
                            cursor: isLoadingDetail && items.length === 0 ? 'wait' : 'pointer',
                            boxShadow: '0 4px 12px rgba(13, 122, 87, 0.25)',
                            transition: 'all 0.2s',
                        }}
                    >
                        <Printer size={16} strokeWidth={2.2} /> Imprimir / PDF
                    </button>

                    <button
                        onClick={onClose}
                        style={{
                            background: '#F1F5F9',
                            border: 'none',
                            color: '#475569',
                            width: '36px',
                            height: '36px',
                            borderRadius: '50%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            transition: 'all 0.2s',
                        }}
                        title="Cerrar"
                    >
                        <X size={18} strokeWidth={2.2} />
                    </button>
                </div>
            </div>

            {/* Printable Document Sheet Container */}
            <div ref={printDocRef} className="printable-sheet-wrapper" style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
                <Letterhead>
                    {/* Watermark in Background */}
                    <div
                        style={{
                            position: 'absolute',
                            top: '50%',
                            left: '50%',
                            transform: 'translate(-50%, -50%) rotate(-30deg)',
                            width: '400px',
                            height: '400px',
                            backgroundImage: 'url(/logo-investments.png)',
                            backgroundRepeat: 'no-repeat',
                            backgroundPosition: 'center',
                            backgroundSize: 'contain',
                            opacity: 0.03,
                            pointerEvents: 'none',
                            zIndex: 0,
                        }}
                    />

                    {/* Metadata columns: Client Info (Left) & Document Info (Right) */}
                    <div
                        style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            marginBottom: '0.85rem',
                            position: 'relative',
                            zIndex: 1,
                            backgroundColor: '#F8FAFC',
                            padding: '8px 12px',
                            borderRadius: '6px',
                            border: '1px solid #E2E8F0',
                        }}
                    >
                        <div style={{ width: '55%' }}>
                            <div
                                style={{
                                    fontSize: '0.62rem',
                                    color: '#475569',
                                    fontWeight: '800',
                                    letterSpacing: '0.05em',
                                    textTransform: 'uppercase',
                                    marginBottom: '2px',
                                }}
                            >
                                DATOS DEL CLIENTE B2B:
                            </div>
                            <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#0F172A', marginBottom: '1px', lineHeight: '1.2' }}>
                                {resolvedCompany}
                            </div>
                            <div style={{ fontSize: '0.70rem', color: '#334155', lineHeight: '1.35' }}>
                                {resolvedNit && <div>NIT: {resolvedNit}</div>}
                                {resolvedAddress && <div>Dirección de Entrega: {resolvedAddress}</div>}
                                {order.purchase_order_number && <div>Orden de Compra (#OC): {order.purchase_order_number}</div>}
                            </div>
                        </div>

                        <div style={{ width: '45%', textAlign: 'right' }}>
                            <div
                                style={{
                                    fontSize: '0.62rem',
                                    color: '#475569',
                                    fontWeight: '800',
                                    letterSpacing: '0.05em',
                                    textTransform: 'uppercase',
                                    marginBottom: '2px',
                                }}
                            >
                                {docHeading}
                            </div>
                            <div style={{ fontSize: '1.0rem', fontWeight: '900', color: '#0D7A57', marginBottom: '1px', fontFamily: 'monospace' }}>
                                {primaryDocCode}
                            </div>
                            <div style={{ fontSize: '0.70rem', color: '#334155', lineHeight: '1.35' }}>
                                <div>Fecha Pedido: {orderDate}</div>
                                <div style={{ marginTop: '2px' }}>
                                    Tipo:{' '}
                                    <span
                                        style={{
                                            fontWeight: '800',
                                            backgroundColor: docBadge.bg,
                                            color: docBadge.color,
                                            border: `1px solid ${docBadge.border}`,
                                            padding: '1px 6px',
                                            borderRadius: '3px',
                                            fontSize: '0.65rem',
                                            display: 'inline-block',
                                        }}
                                    >
                                        {docBadge.label.toUpperCase()}
                                    </span>
                                </div>
                                {deliveryDateStr && <div style={{ marginTop: '1px' }}>Entrega: {deliveryDateStr}</div>}
                            </div>
                        </div>
                    </div>

                    {isLoadingDetail && items.length === 0 ? (
                        <div style={{ padding: '2.5rem 1rem', textAlign: 'center', color: '#475569', fontSize: '0.85rem', fontWeight: '700' }}>
                            <Loader2 className="animate-spin" size={22} style={{ display: 'inline', marginRight: '8px', verticalAlign: 'middle' }} />
                            Cargando detalle de productos...
                        </div>
                    ) : (
                        <>
                            {/* ITEMS TABLE - Regla #4: siempre #ID (accounting_id), prohibido SKU */}
                            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', marginBottom: '0.85rem', position: 'relative', zIndex: 1 }}>
                                <thead>
                                    <tr>
                                        <th style={{ width: '5%', textAlign: 'center' }}>#</th>
                                        <th style={{ width: '12%' }}>#ID</th>
                                        <th style={{ width: '47%' }}>Producto / Descripción</th>
                                        <th style={{ width: '12%', textAlign: 'center' }}>Cant.</th>
                                        <th style={{ width: '12%', textAlign: 'right' }}>Valor Unit.</th>
                                        <th style={{ width: '12%', textAlign: 'right' }}>Total</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {items.map((item, idx) => {
                                        const pName = item.nickname || item.products?.name || 'Producto';
                                        const accId =
                                            item.products?.accounting_id != null && String(item.products.accounting_id).trim() !== ''
                                                ? `#${item.products.accounting_id}`
                                                : '—';
                                        const qty = Number(
                                            item.picked_quantity && Number(item.picked_quantity) > 0
                                                ? item.picked_quantity
                                                : item.quantity || 0
                                        );
                                        const unit = item.unit || item.products?.unit_of_measure || 'Kg';
                                        const price = Number(item.unit_price || 0);
                                        const itemSubtotal = qty * price;

                                        return (
                                            <tr key={item.id || idx}>
                                                <td style={{ textAlign: 'center', color: '#475569', fontWeight: '700' }}>
                                                    {String(idx + 1).padStart(2, '0')}
                                                </td>
                                                <td style={{ fontFamily: 'monospace', color: '#334155', fontWeight: '700' }}>
                                                    {accId}
                                                </td>
                                                <td style={{ fontWeight: '700', color: '#0F172A' }}>
                                                    {pName}
                                                    {item.variant_label ? (
                                                        <span style={{ fontWeight: '500', color: '#475569', fontSize: '0.68rem' }}>
                                                            {' '}
                                                            ({item.variant_label})
                                                        </span>
                                                    ) : null}
                                                </td>
                                                <td style={{ textAlign: 'center', fontWeight: '800', color: '#0F172A' }}>
                                                    {formatQuantity(qty)}{' '}
                                                    <span style={{ fontSize: '0.62rem', color: '#475569', fontWeight: '600' }}>{unit}</span>
                                                </td>
                                                <td style={{ textAlign: 'right', fontWeight: '600', color: '#334155' }}>
                                                    ${formatPrice(price)}
                                                </td>
                                                <td style={{ textAlign: 'right', fontWeight: '800', color: '#0F172A' }}>
                                                    ${formatPrice(itemSubtotal)}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>

                            {/* FINANCIAL SUMMARY TOTALS - Aligned to Right */}
                            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.85rem', position: 'relative', zIndex: 1 }}>
                                <div style={{ width: '270px', backgroundColor: '#F8FAFC', padding: '8px 12px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', fontSize: '0.72rem', color: '#334155' }}>
                                        <span>Subtotal:</span>
                                        <span style={{ fontWeight: '700', color: '#0F172A' }}>${formatPrice(subtotalDisplay)}</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', fontSize: '0.72rem', color: '#334155' }}>
                                        <span>IVA:</span>
                                        <span style={{ fontWeight: '700', color: '#0F172A' }}>${formatPrice(taxAmount)}</span>
                                    </div>
                                    {creditNoteTotal > 0 && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', fontSize: '0.72rem', color: '#991B1B' }}>
                                            <span>
                                                Notas Crédito
                                                {creditNotesList.length > 0 && creditNotesList[0]?.number
                                                    ? ` (${creditNotesList.map((c) => c.number).filter(Boolean).join(', ')})`
                                                    : ''}
                                                :
                                            </span>
                                            <span style={{ fontWeight: '800' }}>-${formatPrice(creditNoteTotal)}</span>
                                        </div>
                                    )}
                                    <div
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            borderTop: '1.5px solid #0F172A',
                                            marginTop: '4px',
                                            paddingTop: '4px',
                                            fontSize: '0.86rem',
                                            fontWeight: '900',
                                        }}
                                    >
                                        <span style={{ color: '#0F172A' }}>{creditNoteTotal > 0 ? 'TOTAL NETO' : 'TOTAL'}</span>
                                        <span style={{ color: '#0D7A57' }}>${formatPrice(netTotal)}</span>
                                    </div>
                                </div>
                            </div>
                        </>
                    )}
                </Letterhead>
            </div>
        </div>
    );
}
