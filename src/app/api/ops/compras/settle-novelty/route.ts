import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyRedBoxStaff } from '@/lib/ops/redBoxAuth';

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
        is_resolved: true,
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

    return NextResponse.json({ ok: true, novelty: updated });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error liquidando reembolso parcial' },
      { status: 500 }
    );
  }
}
