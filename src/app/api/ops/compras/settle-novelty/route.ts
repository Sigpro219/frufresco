import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyRedBoxStaff } from '@/lib/ops/redBoxAuth';
import { getBogotaDateString } from '@/lib/dateUtils';

type SettleStatus = 'settled_cash' | 'settled_credit' | 'dismissed';
const VALID_STATUSES: SettleStatus[] = ['settled_cash', 'settled_credit', 'dismissed'];

export async function POST(request: Request) {
  try {
    const auth = await verifyRedBoxStaff(request);
    if (!auth.authorized || !auth.userId) {
      return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });
    }

    const body = (await request.json()) as {
      noveltyId?: string;
      settlementStatus?: SettleStatus;
    };

    const noveltyId = String(body?.noveltyId || '').trim();
    const settlementStatus = body?.settlementStatus;
    if (!noveltyId || !settlementStatus || !VALID_STATUSES.includes(settlementStatus)) {
      return NextResponse.json(
        { error: 'Se requiere noveltyId y settlementStatus válido (settled_cash | settled_credit | dismissed).' },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    const nowIso = new Date().toISOString();

    const { data: updated, error: updErr } = await admin
      .from('provider_novelties')
      .update({
        settlement_status: settlementStatus,
        settled_at: nowIso,
        settled_by: auth.userId,
        resolved: true,
      })
      .eq('id', noveltyId)
      .eq('settlement_status', 'pending')
      .select('*')
      .maybeSingle();

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json(
        { error: 'La novedad ya fue liquidada o no existe.' },
        { status: 409 }
      );
    }

    let coqRecoveryMovementId: string | null = null;
    if (settlementStatus === 'settled_cash') {
      const recoveryAmount = Number(updated.refund_amount) || 0;
      if (recoveryAmount > 0) {
        const todayBogota = getBogotaDateString();
        const preferredBuyerId = updated.buyer_id || auth.userId;

        // Buscar únicamente una caja ABIERTA del día en que entra el efectivo (jamás reabrir closed_verified)
        const { data: openBudgets } = await admin
          .from('cash_budgets')
          .select('id, buyer_id, status')
          .eq('target_date', todayBogota)
          .in('status', ['accepted', 'authorized'])
          .order('created_at', { ascending: false });

        const targetBudget =
          (openBudgets || []).find((b: any) => b.buyer_id === preferredBuyerId) ||
          (openBudgets || [])[0] ||
          null;

        const { data: cmData, error: cmErr } = await admin
          .from('cash_movements')
          .insert({
            type: 'income',
            category: 'coq_recovery',
            description: `Recuperación CoQ novedad #${String(updated.id).slice(0, 8)}`,
            amount: recoveryAmount,
            payment_method: 'cash',
            provider_id: updated.provider_id || null,
            budget_id: targetBudget?.id || null,
            reference_doc: updated.purchase_id ? String(updated.purchase_id) : null,
            settlement_status: 'not_applicable',
            audit_status: 'approved',
          })
          .select('id')
          .maybeSingle();

        if (!cmErr && cmData?.id) {
          coqRecoveryMovementId = cmData.id;
        }
      }
    }

    return NextResponse.json({ ok: true, novelty: updated, coqRecoveryMovementId });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error liquidando reembolso parcial' },
      { status: 500 }
    );
  }
}
