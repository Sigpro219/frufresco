import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createServerSideClient } from '@/lib/supabase/server';
import { checkUserPermission, type RoleConfigLike } from '@/lib/auth/permissionUtils';

export interface AuthResult {
  authorized: boolean;
  user?: any;
  error?: string;
}

const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');

const getAdminClient = () => {
  const url = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const adminKey = sanitize(process.env.SUPABASE_SERVICE_ROLE_KEY);
  return createSupabaseClient(url, adminKey);
};

const getAnonClient = () => {
  const url = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const anonKey = sanitize(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  return createSupabaseClient(url, anonKey);
};

/**
 * Checks if the request contains a valid Supabase authentication session and required permission.
 * Respects explicit allows (+), denies (-), and fallback to role-based system permissions.
 */
export async function verifySessionAndPermission(request: Request, requiredPermission: string): Promise<AuthResult> {
  const authHeader = request.headers.get('Authorization');
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;

  if (token) {
    // If Bearer token is provided (external API caller)
    return await checkPermissionDirectly(token, requiredPermission);
  }

  // Fallback to Next.js cookies (standard browser sessions)
  try {
    const supabaseServer = await createServerSideClient();
    const { data: { user }, error } = await supabaseServer.auth.getUser();

    if (error || !user) {
      return { authorized: false, error: error?.message || 'Invalid or expired session cookie' };
    }

    return await checkUserPermissionBackend(user, requiredPermission);
  } catch (err: any) {
    return { authorized: false, error: `Permission check exception: ${err.message}` };
  }
}

/**
 * Legacy role check compatibility helper.
 */
export async function verifySessionAndRole(request: Request, allowedRoles?: string[]): Promise<AuthResult> {
  const authHeader = request.headers.get('Authorization');
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;

  if (token) {
    return await checkTokenDirectly(token, allowedRoles);
  }

  try {
    const supabaseServer = await createServerSideClient();
    const { data: { user }, error } = await supabaseServer.auth.getUser();

    if (error || !user) {
      return { authorized: false, error: error?.message || 'Invalid or expired session cookie' };
    }

    return await checkUserRole(user, allowedRoles);
  } catch (err: any) {
    return { authorized: false, error: `Authentication check exception: ${err.message}` };
  }
}

async function checkTokenDirectly(token: string, allowedRoles?: string[]): Promise<AuthResult> {
  try {
    let user: any = null;
    let authError: any = null;

    try {
      const supabase = getAnonClient();
      const res = await supabase.auth.getUser(token);
      user = res.data?.user;
      authError = res.error;
    } catch (e: any) {
      authError = e;
    }

    // Si falló con el anon client, intentar verificar con admin client
    if (!user) {
      try {
        const adminClient = getAdminClient();
        const res = await adminClient.auth.getUser(token);
        user = res.data?.user;
        if (user) authError = null;
      } catch (e: any) {}
    }

    if (!user) {
      return { authorized: false, error: authError?.message || 'Invalid or expired authentication token' };
    }

    return await checkUserRole(user, allowedRoles);
  } catch (err: any) {
    return { authorized: false, error: `Token validation error: ${err.message}` };
  }
}

async function checkPermissionDirectly(token: string, requiredPermission: string): Promise<AuthResult> {
  try {
    let user: any = null;
    let authError: any = null;

    try {
      const supabase = getAnonClient();
      const res = await supabase.auth.getUser(token);
      user = res.data?.user;
      authError = res.error;
    } catch (e: any) {
      authError = e;
    }

    // Si falló con el anon client, intentar verificar con admin client
    if (!user) {
      try {
        const adminClient = getAdminClient();
        const res = await adminClient.auth.getUser(token);
        user = res.data?.user;
        if (user) authError = null;
      } catch (e: any) {}
    }

    if (!user) {
      return { authorized: false, error: authError?.message || 'Invalid or expired authentication token' };
    }

    return await checkUserPermissionBackend(user, requiredPermission);
  } catch (err: any) {
    return { authorized: false, error: `Token permission validation error: ${err.message}` };
  }
}

async function checkUserRole(user: any, allowedRoles?: string[]): Promise<AuthResult> {
  if (!allowedRoles || allowedRoles.length === 0) {
    return { authorized: true, user };
  }

  try {
    const adminClient = getAdminClient();
    const { data: profile, error: profileError } = await adminClient
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();

    if (profileError || !profile) {
      return { authorized: false, error: 'User profile not found or read error' };
    }

    if (!allowedRoles.includes(profile.role)) {
      return { authorized: false, error: `Role '${profile.role}' is not authorized for this operation` };
    }

    return { authorized: true, user };
  } catch (err: any) {
    return { authorized: false, error: `Role check database error: ${err.message}` };
  }
}

async function checkUserPermissionBackend(user: any, requiredPermission: string): Promise<AuthResult> {
  try {
    const adminClient = getAdminClient();

    // 1. Fetch user profile
    const { data: profile, error: profileError } = await adminClient
      .from('profiles')
      .select('role, custom_permissions, is_active')
      .eq('id', user.id)
      .single();

    if (profileError || !profile) {
      return { authorized: false, error: 'User profile not found or read error' };
    }
    if (profile.is_active === false) {
      return { authorized: false, error: 'User account is inactive' };
    }

    // 2. Load system_roles (tolerante a JSONB o TEXT)
    const { data: settingData } = await adminClient
      .from('app_settings')
      .select('value')
      .eq('key', 'system_roles')
      .maybeSingle();

    let rolesConfig: RoleConfigLike[] = [];
    if (settingData?.value) {
      try {
        const parsed = typeof settingData.value === 'string'
          ? JSON.parse(settingData.value)
          : settingData.value;
        if (Array.isArray(parsed)) rolesConfig = parsed as RoleConfigLike[];
      } catch (e) {
        console.error('Error parsing system_roles settings:', e);
      }
    }

    const allowed = checkUserPermission(
      {
        role: profile.role,
        custom_permissions: Array.isArray(profile.custom_permissions) ? profile.custom_permissions : [],
      },
      requiredPermission,
      rolesConfig
    );

    if (allowed) {
      return { authorized: true, user };
    }

    return { authorized: false, error: `Access denied: missing permission '${requiredPermission}'` };
  } catch (err: any) {
    return { authorized: false, error: `Permission check database error: ${err.message}` };
  }
}
