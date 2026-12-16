'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Printer, ArrowLeft, Loader2, FileText, Wallet, Coins, AlertCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatMoney } from '@/lib/adminTheme';
import { getBogotaDateString } from '@/lib/dateUtils';
import { printViaNewWindow, DirectPdfSaveButton } from '@/components/print';

type PrintMode = 'equivalents' | 'cash-delivery' | 'cash-arqueo';

interface HalfSheetDoc {
  id: string;
  kind: PrintMode;
  docTitle: string;
  folioRight: string;
  secondaryFolio?: string;
  dateStr: string;
  partyTitle: string;
  partyName: string;
  partyIdLabel: string;
  partyIdValue: string;
  paymentLabel: string;
  lines: Array<{ code: string; desc: string; qty: string; total: number }>;
  totalAmount: number;
  showTotal?: boolean;
  pageBadge?: string;
  notes?: string;
  signatureUrl?: string | null;
  signatureCaption: string;
}

const MAX_LINES_PER_HALF_SHEET = 7;

function paginateHalfSheetDoc(doc: HalfSheetDoc): HalfSheetDoc[] {
  if (doc.lines.length <= MAX_LINES_PER_HALF_SHEET) {
    return [{ ...doc, showTotal: true }];
  }
  const chunks: Array<HalfSheetDoc['lines']> = [];
  for (let i = 0; i < doc.lines.length; i += MAX_LINES_PER_HALF_SHEET) {
    chunks.push(doc.lines.slice(i, i + MAX_LINES_PER_HALF_SHEET));
  }
  return chunks.map((chunk, idx) => ({
    ...doc,
    id: `${doc.id}_p${idx + 1}`,
    lines: chunk,
    showTotal: idx === chunks.length - 1,
    pageBadge: `Pág. ${idx + 1}/${chunks.length}`,
  }));
}

function EquivalentsPrintInner() {
  const searchParams = useSearchParams();
  const modeParam = (searchParams.get('mode') || 'equivalents') as PrintMode;
  const mode: PrintMode = ['equivalents', 'cash-delivery', 'cash-arqueo'].includes(modeParam)
    ? modeParam
    : 'equivalents';
  const batchId = searchParams.get('batchId') || '';
  const dateParam = searchParams.get('date') || getBogotaDateString();
  const budgetIdParam = searchParams.get('budgetId') || '';
  const buyerIdParam = searchParams.get('buyerId') || '';

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [docs, setDocs] = useState<HalfSheetDoc[]>([]);
  const printContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        setLoadError(null);

        if (mode === 'equivalents') {
          let q = supabase
            .from('procurement_settlement_documents')
            .select('*, provider:providers(name, tax_id)')
            .order('eq_number', { ascending: true });
          if (batchId) q = q.eq('batch_id', batchId);
          else q = q.eq('delivery_date', dateParam);

          const { data: docRows, error: dErr } = await q;
          if (dErr) throw dErr;

          const settlementDocs = docRows || [];
          const docIds = settlementDocs.map((d: any) => d.id);

          let purchaseLines: any[] = [];
          let serviceLines: any[] = [];
          const recMap: Record<string, number> = {};

          if (docIds.length > 0) {
            const [pRes, sRes] = await Promise.all([
              supabase
                .from('purchases')
                .select(
                  'id, settlement_document_id, quantity, purchase_unit, total_cost, product:products(name, accounting_id, unit_of_measure, weight_kg)'
                )
                .in('settlement_document_id', docIds),
              supabase
                .from('cash_movements')
                .select('settlement_document_id, category, puc_code, description, amount')
                .in('settlement_document_id', docIds),
            ]);
            if (pRes.error) throw pRes.error;
            if (sRes.error) throw sRes.error;
            purchaseLines = pRes.data || [];
            serviceLines = sRes.data || [];

            const purchaseIds = purchaseLines.map((p) => p.id).filter(Boolean);
            if (purchaseIds.length > 0) {
              const { data: movs } = await supabase
                .from('inventory_movements')
                .select('reference_id, type, status_from, status_to, quantity')
                .in('reference_id', purchaseIds)
                .eq('reference_type', 'purchase_reception');
              (movs || []).forEach((m: any) => {
                if (!m.reference_id) return;
                const ok =
                  (m.type === 'entry' && m.status_to === 'available') ||
                  (m.type === 'transfer' &&
                    m.status_from === 'in_process' &&
                    m.status_to === 'available');
                if (ok) recMap[m.reference_id] = (recMap[m.reference_id] || 0) + (Number(m.quantity) || 0);
              });
            }
          }

          const mapped = settlementDocs.flatMap((d: any) => {
            const pItems = purchaseLines.filter((p) => p.settlement_document_id === d.id);
            const sItems = serviceLines.filter((s) => s.settlement_document_id === d.id);
            const lines =
              pItems.length > 0
                ? pItems.map((p) => {
                    const recQty = recMap[p.id] || 0;
                    const uom = String(p.product?.unit_of_measure || 'Kg').toLowerCase();
                    let qtyLabel = `${p.quantity} ${p.purchase_unit || 'Kg'}`;
                    if (recQty > 0) {
                      if (uom === 'kg' || uom === 'kilo' || uom === 'kilogramo') {
                        qtyLabel = `${recQty.toLocaleString('es-CO', { maximumFractionDigits: 2 })} kg`;
                      } else if (uom === 'lb' || uom === 'libra') {
                        qtyLabel = `${(recQty * 0.5).toLocaleString('es-CO', { maximumFractionDigits: 2 })} kg`;
                      } else if (Number(p.product?.weight_kg) > 0) {
                        qtyLabel = `${(recQty * Number(p.product.weight_kg)).toLocaleString('es-CO', { maximumFractionDigits: 2 })} kg`;
                      } else {
                        qtyLabel = `${recQty.toLocaleString('es-CO', { maximumFractionDigits: 2 })} Und.`;
                      }
                    }
                    return {
                      code: p.product?.accounting_id ? `#${p.product.accounting_id}` : '—',
                      desc: p.product?.name || 'Producto',
                      qty: qtyLabel,
                      total: Number(p.total_cost) || 0,
                    };
                  })
                : sItems.map((s) => ({
                    code: s.puc_code || (s.category === 'transporte' ? '523550' : '529595'),
                    desc: `${s.category || 'Gasto'} · ${s.description || ''}`,
                    qty: '1 Und.',
                    total: Number(s.amount) || 0,
                  }));

            return paginateHalfSheetDoc({
              id: d.id,
              kind: 'equivalents',
              docTitle: 'DOCUMENTO EQUIVALENTE A FACTURA (Art. 3 Dec. 522/2003)',
              folioRight: `N° ${d.eq_number}`,
              secondaryFolio: `DSI ${d.dsi_number}`,
              dateStr: d.delivery_date || dateParam,
              partyTitle: 'PROVEEDOR / BENEFICIARIO',
              partyName: d.provider?.name || 'Proveedor Plaza',
              partyIdLabel: 'NIT / CC',
              partyIdValue: d.provider?.tax_id || 'SIN NIT',
              paymentLabel: d.payment_method === 'credit' ? 'CRÉDITO' : 'CONTADO',
              lines,
              totalAmount: Number(d.total_amount) || 0,
              signatureUrl: d.vendor_signature_url || null,
              signatureCaption: 'Firma / Sello del Proveedor',
            });
          });
          setDocs(mapped);
        } else {
          // Consultar cash_budgets sin FK hint frágil y resolver nombres en profiles aparte
          let q = supabase.from('cash_budgets').select('*').order('created_at', { ascending: true });
          if (mode === 'cash-delivery') {
            if (budgetIdParam) q = q.eq('id', budgetIdParam);
            else q = q.eq('target_date', dateParam);
          } else {
            q = q.eq('target_date', dateParam);
            if (buyerIdParam) q = q.eq('buyer_id', buyerIdParam);
          }

          const { data: budgets, error: bErr } = await q;
          if (bErr) throw bErr;

          const budgetRows = budgets || [];
          const buyerIds = Array.from(
            new Set(budgetRows.map((b: any) => b.buyer_id).filter(Boolean))
          ) as string[];

          const profileMap: Record<string, string> = {};
          if (buyerIds.length > 0) {
            const { data: profs } = await supabase
              .from('profiles')
              .select('id, contact_name, email')
              .in('id', buyerIds);
            (profs || []).forEach((pr: any) => {
              profileMap[pr.id] = pr.contact_name || pr.email || 'Comprador Plaza';
            });
          }

          if (mode === 'cash-delivery') {
            const mapped: HalfSheetDoc[] = budgetRows.map((b: any) => {
              const base = Number(b.amount) || 0;
              const rollover = Number(b.rollover_in_amount) || 0;
              return {
                id: b.id,
                kind: 'cash-delivery',
                docTitle: 'ACTA DE ENTREGA DE EFECTIVO PARA COMPRAS (CAJA MENOR)',
                folioRight: b.voucher_number || `CAJ-${String(b.id).slice(0, 6).toUpperCase()}`,
                secondaryFolio: `Turno ${b.target_date}`,
                dateStr: b.target_date || dateParam,
                partyTitle: 'COMPRADOR RESPONSABLE',
                partyName:
                  (b.buyer_id && profileMap[b.buyer_id]) || b.buyer_name || 'Comprador Plaza',
                partyIdLabel: 'Estado',
                partyIdValue: b.status || 'accepted',
                paymentLabel: 'EFECTIVO ASIGNADO',
                lines: [
                  { code: 'BASE', desc: 'Efectivo entregado en turno', qty: '1', total: base },
                  ...(rollover > 0
                    ? [{ code: 'ARR', desc: 'Arrastre / saldo anterior', qty: '1', total: rollover }]
                    : []),
                ],
                totalAmount: base + rollover,
                showTotal: true,
                signatureUrl: b.acceptance_signature_url || null,
                signatureCaption: 'Firma de Aceptación del Comprador',
              };
            });
            setDocs(mapped);
          } else {
            const byBuyer = new Map<string, any[]>();
            budgetRows.forEach((b: any) => {
              const k = b.buyer_id || b.buyer_name || b.id;
              if (!byBuyer.has(k)) byBuyer.set(k, []);
              byBuyer.get(k)!.push(b);
            });

            const mapped: HalfSheetDoc[] = Array.from(byBuyer.entries()).map(([k, rows]) => {
              const primary = rows[0];
              const delivered = rows.reduce(
                (acc, r) => acc + (Number(r.amount) || 0) + (Number(r.rollover_in_amount) || 0),
                0
              );
              const verifiedReturn = rows.reduce(
                (acc, r) => acc + (Number(r.verified_return_amount) || 0),
                0
              );
              const variance = rows.reduce((acc, r) => acc + (Number(r.variance_amount) || 0), 0);
              const reason = rows.find((r) => r.variance_reason)?.variance_reason || '';
              const arq =
                rows.find((r) => r.arqueo_voucher_number)?.arqueo_voucher_number ||
                `ARQ-${String(k).slice(0, 6).toUpperCase()}`;
              const sig = rows.find((r) => r.closing_signature_url)?.closing_signature_url || null;

              return {
                id: String(k),
                kind: 'cash-arqueo',
                docTitle: 'COMPROBANTE DE ARQUEO Y CIERRE DE CAJA MENOR',
                folioRight: arq,
                secondaryFolio: `Cierre ${dateParam}`,
                dateStr: dateParam,
                partyTitle: 'COMPRADOR ARQUEADO',
                partyName:
                  (primary.buyer_id && profileMap[primary.buyer_id]) ||
                  primary.buyer_name ||
                  'Comprador Plaza',
                partyIdLabel: 'Entregas',
                partyIdValue: `${rows.length} bolsa(s)`,
                paymentLabel:
                  primary.status === 'closed_verified' ? 'CERRADO VERIFICADO' : primary.status,
                lines: [
                  {
                    code: 'ENT',
                    desc: 'Total efectivo entregado (Base + Arrastre)',
                    qty: `${rows.length}`,
                    total: delivered,
                  },
                  {
                    code: 'DEV',
                    desc: 'Efectivo físico contado / devuelto en arqueo',
                    qty: '1',
                    total: verifiedReturn,
                  },
                  {
                    code: 'DIF',
                    desc: `Diferencia de arqueo ${reason ? `(${reason})` : ''}`,
                    qty: '1',
                    total: variance,
                  },
                ],
                totalAmount: verifiedReturn,
                showTotal: true,
                notes: reason || undefined,
                signatureUrl: sig,
                signatureCaption: 'Firma Verificación Tesorería / Comprador',
              };
            });
            setDocs(mapped);
          }
        }
      } catch (err: unknown) {
        setLoadError(
          err instanceof Error ? err.message : 'Error cargando documentos para impresión.'
        );
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [mode, batchId, dateParam, budgetIdParam, buyerIdParam]);

  const sheets = useMemo(() => {
    const pages: HalfSheetDoc[][] = [];
    for (let i = 0; i < docs.length; i += 2) {
      pages.push(docs.slice(i, i + 2));
    }
    return pages;
  }, [docs]);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#E2E8F0', paddingBottom: '3rem' }}>
      <style>{`
        @media print {
          @page { size: letter portrait; margin: 6mm 8mm; }
          .no-print { display: none !important; }
          body { background: white !important; }
        }
      `}</style>

      {/* Toolbar */}
      <div
        className="no-print"
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 30,
          backgroundColor: 'white',
          borderBottom: '1px solid #CBD5E1',
          padding: '0.75rem 1.25rem',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          <Link
            href="/admin/procurement"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.45rem 0.75rem',
              borderRadius: '8px',
              border: '1px solid #CBD5E1',
              color: '#0F172A',
              fontWeight: 700,
              fontSize: '0.8rem',
              textDecoration: 'none',
            }}
          >
            <ArrowLeft size={15} /> Compras Bodega
          </Link>

          <Link
            href={`/admin/procurement/equivalents-print?mode=equivalents&date=${dateParam}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.3rem',
              padding: '0.45rem 0.75rem',
              borderRadius: '8px',
              backgroundColor: mode === 'equivalents' ? '#065F46' : '#F1F5F9',
              color: mode === 'equivalents' ? 'white' : '#0F172A',
              fontWeight: 800,
              fontSize: '0.78rem',
              textDecoration: 'none',
            }}
          >
            <FileText size={14} /> Equivalentes (EQ)
          </Link>
          <Link
            href={`/admin/procurement/equivalents-print?mode=cash-delivery&date=${dateParam}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.3rem',
              padding: '0.45rem 0.75rem',
              borderRadius: '8px',
              backgroundColor: mode === 'cash-delivery' ? '#065F46' : '#F1F5F9',
              color: mode === 'cash-delivery' ? 'white' : '#0F172A',
              fontWeight: 800,
              fontSize: '0.78rem',
              textDecoration: 'none',
            }}
          >
            <Wallet size={14} /> Actas Entrega (CAJ)
          </Link>
          <Link
            href={`/admin/procurement/equivalents-print?mode=cash-arqueo&date=${dateParam}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.3rem',
              padding: '0.45rem 0.75rem',
              borderRadius: '8px',
              backgroundColor: mode === 'cash-arqueo' ? '#065F46' : '#F1F5F9',
              color: mode === 'cash-arqueo' ? 'white' : '#0F172A',
              fontWeight: 800,
              fontSize: '0.78rem',
              textDecoration: 'none',
            }}
          >
            <Coins size={14} /> Arqueos (ARQ)
          </Link>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <DirectPdfSaveButton
            docType="procurement_equivalents"
            selectedDate={dateParam}
            containerRef={printContainerRef}
          />
          <button
            type="button"
            onClick={() =>
              printViaNewWindow({
                element: printContainerRef.current,
                title: `Equivalentes_MediaCarta_${dateParam}`,
                paperSize: 'letter',
                orientation: 'portrait',
                margin: '6mm 8mm',
              })
            }
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.5rem 0.95rem',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: '#0F172A',
              color: 'white',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: 'pointer',
            }}
          >
            <Printer size={15} /> Imprimir Media Carta (2xHoja)
          </button>
        </div>
      </div>

      {/* Print Container */}
      <div ref={printContainerRef} style={{ maxWidth: '215.9mm', margin: '1rem auto' }}>
        {loading ? (
          <div style={{ backgroundColor: 'white', padding: '3rem', textAlign: 'center', borderRadius: '12px' }}>
            <Loader2 size={26} className="animate-spin" style={{ margin: '0 auto 0.5rem' }} />
            Cargando documentos para impresión media carta...
          </div>
        ) : loadError ? (
          <div
            style={{
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#991B1B',
              padding: '1.5rem',
              borderRadius: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              fontWeight: 700,
            }}
          >
            <AlertCircle size={20} /> {loadError}
          </div>
        ) : sheets.length === 0 ? (
          <div style={{ backgroundColor: 'white', padding: '3rem', textAlign: 'center', borderRadius: '12px', color: '#475569' }}>
            No se encontraron documentos para la fecha o lote seleccionado ({dateParam}).
          </div>
        ) : (
          sheets.map((pair, pageIdx) => (
            <div
              key={pageIdx}
              className="print-sheet"
              style={{
                width: '215.9mm',
                minHeight: '266mm',
                backgroundColor: 'white',
                margin: '0 auto 1rem',
                padding: '4mm 6mm',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                pageBreakAfter: pageIdx < sheets.length - 1 ? 'always' : 'auto',
              }}
            >
              {pair.map((doc, halfIdx) => (
                <React.Fragment key={doc.id}>
                  <div
                    style={{
                      height: '126mm',
                      border: '1.2px solid #0F172A',
                      borderRadius: '6px',
                      padding: '4mm 5mm',
                      boxSizing: 'border-box',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      fontFamily: 'system-ui, -apple-system, sans-serif',
                      color: '#0F172A',
                    }}
                  >
                    <div>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'flex-start',
                          borderBottom: '1px solid #CBD5E1',
                          paddingBottom: '2.5mm',
                          marginBottom: '2.5mm',
                        }}
                      >
                        <div>
                          <div style={{ fontSize: '11pt', fontWeight: 900, letterSpacing: '0.02em' }}>
                            INVESTMENTS CORTES SAS
                          </div>
                          <div style={{ fontSize: '7.5pt', color: '#334155', fontWeight: 600 }}>
                            NIT: 901399217 · Tel: 711 4466 - 768 1568 · Cel: 315 406 3876
                          </div>
                          <div style={{ fontSize: '7pt', color: '#475569' }}>
                            gestión.contable@frufresco.com · Bogotá D.C., Colombia
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '7.2pt', fontWeight: 800, color: '#065F46' }}>
                            {doc.docTitle}
                          </div>
                          <div style={{ fontSize: '11pt', fontWeight: 900, color: '#DC2626' }}>
                            {doc.folioRight}{' '}
                            {doc.pageBadge && (
                              <span style={{ fontSize: '7.5pt', color: '#475569' }}>
                                ({doc.pageBadge})
                              </span>
                            )}
                          </div>
                          {doc.secondaryFolio && (
                            <div style={{ fontSize: '7.5pt', fontWeight: 700, color: '#334155' }}>
                              {doc.secondaryFolio}
                            </div>
                          )}
                        </div>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: '8pt',
                          marginBottom: '2.5mm',
                          backgroundColor: '#F8FAFC',
                          padding: '2mm 3mm',
                          borderRadius: '4px',
                        }}
                      >
                        <div>
                          <span style={{ fontWeight: 800 }}>{doc.partyTitle}:</span> {doc.partyName} ·{' '}
                          <strong>{doc.partyIdLabel}:</strong> {doc.partyIdValue}
                        </div>
                        <div>
                          <strong>Fecha:</strong> {doc.dateStr} · <strong>{doc.paymentLabel}</strong>
                        </div>
                      </div>

                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '7.8pt' }}>
                        <thead>
                          <tr
                            style={{
                              borderBottom: '1px solid #0F172A',
                              textAlign: 'left',
                              backgroundColor: '#F1F5F9',
                            }}
                          >
                            <th style={{ padding: '1.2mm 2mm', width: '16%' }}>#ID / Cta</th>
                            <th style={{ padding: '1.2mm 2mm', width: '48%' }}>Descripción</th>
                            <th style={{ padding: '1.2mm 2mm', width: '16%', textAlign: 'right' }}>
                              Cant.
                            </th>
                            <th style={{ padding: '1.2mm 2mm', width: '20%', textAlign: 'right' }}>
                              Total
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {doc.lines.map((l, idx) => (
                            <tr key={idx} style={{ borderBottom: '0.5px solid #E2E8F0' }}>
                              <td style={{ padding: '1mm 2mm', fontWeight: 700 }}>{l.code}</td>
                              <td style={{ padding: '1mm 2mm' }}>{l.desc}</td>
                              <td style={{ padding: '1mm 2mm', textAlign: 'right' }}>{l.qty}</td>
                              <td style={{ padding: '1mm 2mm', textAlign: 'right', fontWeight: 700 }}>
                                {formatMoney(l.total)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-end',
                        borderTop: '1px solid #CBD5E1',
                        paddingTop: '2.5mm',
                      }}
                    >
                      <div style={{ width: '58%' }}>
                        {doc.signatureUrl ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '3mm' }}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={doc.signatureUrl}
                              alt="Firma"
                              style={{
                                height: '14mm',
                                maxWidth: '48mm',
                                objectFit: 'contain',
                                borderBottom: '1px solid #0F172A',
                              }}
                            />
                            <span style={{ fontSize: '7pt', fontWeight: 700, color: '#334155' }}>
                              {doc.signatureCaption}
                            </span>
                          </div>
                        ) : (
                          <div
                            style={{
                              borderTop: '1px solid #0F172A',
                              width: '58mm',
                              paddingTop: '1mm',
                              fontSize: '7pt',
                              fontWeight: 700,
                              marginTop: '8mm',
                            }}
                          >
                            {doc.signatureCaption} / NIT / CC
                          </div>
                        )}
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        {doc.showTotal ? (
                          <>
                            <div style={{ fontSize: '7.5pt', fontWeight: 700, color: '#475569' }}>
                              TOTAL DOCUMENTO
                            </div>
                            <div style={{ fontSize: '12pt', fontWeight: 900 }}>
                              {formatMoney(doc.totalAmount)}
                            </div>
                          </>
                        ) : (
                          <div style={{ fontSize: '7.5pt', fontWeight: 700, color: '#475569' }}>
                            Continúa en siguiente página →
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {halfIdx === 0 && pair.length === 2 && (
                    <div
                      style={{
                        borderTop: '1px dashed #94A3B8',
                        margin: '2mm 0',
                        textAlign: 'center',
                        fontSize: '6.5pt',
                        color: '#94A3B8',
                      }}
                    >
                      --- Línea de corte media carta ---
                    </div>
                  )}
                </React.Fragment>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default function ProcurementEquivalentsPrintPage() {
  return (
    <Suspense
      fallback={
        <div style={{ padding: '3rem', textAlign: 'center' }}>
          Cargando vista de impresión media carta...
        </div>
      }
    >
      <EquivalentsPrintInner />
    </Suspense>
  );
}
