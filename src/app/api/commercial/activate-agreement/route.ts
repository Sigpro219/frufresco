import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { cleanupConflictingAgreementsForClients } from '@/lib/commercial/agreementConflictGuard';
import { evaluateAgreementEffectiveWindow } from '@/lib/commercial/agreementEffectiveGuard';
import { getBogotaDateString } from '@/lib/dateUtils';

export async function POST(req: Request) {
  try {
    const supabaseAdmin = createAdminClient();
    const actor = await resolveGovernanceActor(req, supabaseAdmin);
    if (!actor.ok) {
      return NextResponse.json({ error: actor.error }, { status: actor.status });
    }

    const {
      quoteId,
      clientId,
      clientName,
      validityStart,
      validityEnd,
      agreementItems = [],
      exceptionId,
    } = await req.json();

    if (!quoteId && !agreementItems.length) {
      return NextResponse.json({ error: 'Faltan parámetros del acuerdo' }, { status: 400 });
    }

    const startDateStr = validityStart || getBogotaDateString();
    const effectiveEval = evaluateAgreementEffectiveWindow(startDateStr);
    let consumedPostCutoff = false;

    if (effectiveEval.requiresPostCutoffWarning && !actor.canManageGovernance) {
      if (!exceptionId) {
        return NextResponse.json(
          {
            error:
              'Después de la 1:00 p. m. se requiere un permiso especial aprobado para activar acuerdos vigentes hoy.',
            code: 'POST_1PM_CUTOFF_EXCEPTION_REQUIRED',
          },
          { status: 403 }
        );
      }

      const { data: consumeData, error: consumeErr } = await supabaseAdmin.rpc(
        'consume_system_exception',
        {
          p_exception_id: String(exceptionId),
          p_actor_id: actor.userId,
          p_rule_code: 'AGREEMENT_POST_1PM_CUTOFF',
          p_target_entity_id: clientId || quoteId || null,
        }
      );

      if (consumeErr) throw consumeErr;
      const consumeRow = Array.isArray(consumeData) ? consumeData[0] : consumeData;
      if (!consumeRow?.consumed) {
        return NextResponse.json(
          {
            error:
              consumeRow?.message ||
              'Permiso especial inválido, vencido o perteneciente a otro usuario.',
            code: 'POST_1PM_CUTOFF_EXCEPTION_REQUIRED',
          },
          { status: 403 }
        );
      }
      consumedPostCutoff = true;
    }

    let activeQuoteId = quoteId;

    // Portero Único Cross-Canal (Escenario 480): degradar acuerdos previos a 'superseded' y limpiar Listas Maestras previas
    if (clientId) {
      try {
        await cleanupConflictingAgreementsForClients(supabaseAdmin, [clientId], {
          keepQuoteId: activeQuoteId || null
        });
      } catch (supErr) {
        console.warn('[Activate Agreement API] Notice degrading prior agreements:', supErr);
      }
    }

    // 1. If no quoteId provided, create a finalized quote record
    if (!activeQuoteId) {
      let subtotalAmount = 0;
      let totalTaxAmount = 0;

      const itemsPayload = agreementItems.map((item: any) => {
        const unitPrice = Number(item.counter_price || item.client_proposed_price || 0);
        const ivaRate = Number(item.matched_product?.iva_rate || item.iva_rate || 0);
        const ivaAmount = unitPrice * (ivaRate / 100);
        const totalPrice = unitPrice + ivaAmount;

        subtotalAmount += unitPrice;
        totalTaxAmount += ivaAmount;

        return {
          product_id: item.matched_product?.id || null,
          product_name: item.matched_product?.name || item.client_product_name,
          quantity: 1,
          cost_basis: Number(item.cost_basis || 0),
          margin_percent: Number(item.margin_percent || 0),
          unit_price: unitPrice,
          iva_rate: ivaRate,
          iva_amount: ivaAmount,
          total_price: totalPrice
        };
      });

      const totalAmount = subtotalAmount + totalTaxAmount;

      const [y, m, d] = startDateStr.split('-');
      const formattedDate = `${d}-${m}-${y.slice(-2)}`;
      const canonicalSnapshotName = `${clientName || 'Cliente'} - ${formattedDate}`;

      const { data: newQuote, error: qErr } = await supabaseAdmin
        .from('quotes')
        .insert([{
          client_id: clientId || null,
          client_name: clientName || 'Cliente',
          subtotal_amount: subtotalAmount,
          total_tax_amount: totalTaxAmount,
          total_amount: totalAmount,
          status: 'agreement',
          version: 2,
          start_date: startDateStr,
          valid_until: validityEnd || null,
          model_snapshot_name: canonicalSnapshotName,
          created_by: actor.userId,
          created_by_name: actor.actorName,
        }])
        .select()
        .single();

      if (qErr) throw qErr;
      activeQuoteId = newQuote.id;

      if (itemsPayload.length > 0) {
        const itemsWithQuoteId = itemsPayload.map(i => ({ ...i, quote_id: activeQuoteId }));
        await supabaseAdmin.from('quote_items').insert(itemsWithQuoteId);
      }
    } else {
      // Update existing quote to 'agreement'
      await supabaseAdmin
        .from('quotes')
        .update({
          status: 'agreement',
          client_id: clientId || null,
          start_date: validityStart || getBogotaDateString(),
          valid_until: validityEnd || null,
          updated_at: new Date().toISOString(),
          updated_by: actor.userId,
          updated_by_name: actor.actorName,
        })
        .eq('id', activeQuoteId);
    }

    // Registrar evento en audit_logs según SPEC.md Secc. 7.4 y 7.5
    try {
      await insertAuditLogSafe(supabaseAdmin, {
        action: 'ACTIVATE_commercial_agreement',
        module: 'COMMERCIAL',
        collaboratorName: actor.actorName,
        collaboratorId: actor.userId,
        details: {
          quote_id: activeQuoteId,
          client_id: clientId || null,
          client_name: clientName || 'Cliente',
          start_date: startDateStr,
          valid_until: validityEnd || null,
          items_count: agreementItems.length,
          post_1pm_exception: consumedPostCutoff,
          exception_id: exceptionId || null,
          timestamp: new Date().toISOString()
        }
      });
    } catch (auditErr) {
      console.warn('[Activate Agreement API] Notice inserting audit_logs:', auditErr);
    }

    return NextResponse.json({
      success: true,
      message: 'Acuerdo Comercial fijado y activado exitosamente',
      quoteId: activeQuoteId,
      validUntil: validityEnd
    });

  } catch (err: any) {
    console.error('[Activate Agreement API] Error:', err);
    return NextResponse.json({ error: err.message || 'Error activating agreement' }, { status: 500 });
  }
}
