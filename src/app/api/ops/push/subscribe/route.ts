import { NextResponse } from 'next/server';
import { verifySessionAndRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase';

export async function POST(request: Request) {
  try {
    const auth = await verifySessionAndRole(request);
    if (!auth.authorized || !auth.user?.id) {
      return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: 401 });
    }

    const body = await request.json();
    const sub = body?.subscription;
    const endpoint = String(sub?.endpoint || '').trim();
    const p256dh = String(sub?.keys?.p256dh || '').trim();
    const authKey = String(sub?.keys?.auth || '').trim();

    if (!endpoint || !p256dh || !authKey) {
      return NextResponse.json(
        { error: 'Suscripción Web Push incompleta.' },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    const { error } = await admin.from('push_subscriptions').upsert(
      {
        user_id: auth.user.id,
        endpoint,
        p256dh,
        auth: authKey,
        user_agent: request.headers.get('user-agent') || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'endpoint' }
    );

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error guardando suscripción Push' },
      { status: 500 }
    );
  }
}
