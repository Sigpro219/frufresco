import { verifySessionAndRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase';
import { isOperationalStaffProfile } from '@/lib/ops/operationalShift';

export async function verifyRedBoxStaff(request: Request): Promise<{
  authorized: boolean;
  userId?: string;
  error?: string;
  status?: number;
}> {
  const auth = await verifySessionAndRole(request);
  if (!auth.authorized || !auth.user?.id) {
    return {
      authorized: false,
      error: auth.error || 'No autorizado',
      status: 401,
    };
  }

  const admin = createAdminClient();
  const { data: callerProfile, error: profErr } = await admin
    .from('profiles')
    .select('id, role')
    .eq('id', auth.user.id)
    .maybeSingle();

  if (profErr || !callerProfile || !isOperationalStaffProfile(callerProfile)) {
    return {
      authorized: false,
      error: 'Acceso restringido a personal operativo interno',
      status: 403,
    };
  }

  return { authorized: true, userId: auth.user.id };
}
