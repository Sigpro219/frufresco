import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { normalizeAliasKey, normalizeAliasesMap } from '@/lib/orders/productAliasUtils';
import { verifyStaffRequest } from '@/lib/auth/verifyStaffBearer';

export async function POST(request: Request) {
  try {
    const supabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || '',
      process.env.SUPABASE_SERVICE_ROLE_KEY || ''
    );

    const auth = await verifyStaffRequest(request, supabaseAdmin);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { newAliases } = await request.json(); // { "fresa": "UUID-123" }
    
    if (!newAliases || Object.keys(newAliases).length === 0) {
      return NextResponse.json({ success: true, message: 'No new aliases' });
    }

    // Read existing
    const { data: existingData, error: readError } = await supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', 'ai_product_aliases')
      .single();

    let rawExisting: Record<string, string> = {};
    if (!readError && existingData?.value) {
      try {
        rawExisting = typeof existingData.value === 'string' ? JSON.parse(existingData.value) : existingData.value;
      } catch (e) {}
    }

    const normalizedExisting = normalizeAliasesMap(rawExisting);
    const normalizedNew: Record<string, string> = {};
    for (const [k, v] of Object.entries(newAliases as Record<string, string>)) {
      const normKey = normalizeAliasKey(k);
      if (normKey && v) {
        normalizedNew[normKey] = v;
      }
    }

    // Merge (explicit operator updates override existing)
    const mergedAliases = { ...normalizedExisting, ...normalizedNew };

    // Upsert
    const { error: upsertError } = await supabaseAdmin
      .from('app_settings')
      .upsert({ 
        key: 'ai_product_aliases', 
        value: JSON.stringify(mergedAliases)
      });

    if (upsertError) throw upsertError;

    return NextResponse.json({ success: true });

  } catch (error: any) {
    console.error('Error updating aliases:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
