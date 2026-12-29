import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyRecogidaDispatcher } from '@/lib/ops/recogidaPush';
import { mergeWarehouseOperators } from '@/lib/ops/recogidaHelpers';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export async function GET(request: Request) {
  try {
    const auth = await verifyRecogidaDispatcher(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: auth.status || 401 });
    }

    const admin = createAdminClient();
    const [{ data: collaborators, error: colErr }, { data: profiles, error: profErr }] = await Promise.all([
      admin
        .from('collaborators_directory_public')
        .select('id, contact_name, role, email, specialty, is_active')
        .eq('is_active', true)
        .ilike('specialty', 'BODEGA'),
      admin
        .from('profiles')
        .select('id, role, contact_name, company_name, email, custom_permissions, collaborator_id')
        .or('role.is.null,role.not.in.(b2b_client,b2c_client,client)')
        .order('contact_name', { ascending: true }),
    ]);

    if (colErr) {
      return NextResponse.json({ error: colErr.message }, { status: 500 });
    }
    if (profErr) {
      return NextResponse.json({ error: profErr.message }, { status: 500 });
    }

    const operators = mergeWarehouseOperators(collaborators || [], profiles || []);
    return NextResponse.json({ operators });
  } catch (err: unknown) {
    return captureApiFailure(err, '/api/ops/recogida/operators', { module: 'recogida' });
  }
}
