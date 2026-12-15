import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifySessionAndPermission } from '@/lib/auth';

function getSupabaseAdmin() {
    const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/^["']|["']$/g, '');
    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim().replace(/^["']|["']$/g, '');
    if (!supabaseUrl || !serviceRoleKey) {
        throw new Error('MISSING_SERVICE_ROLE_KEY');
    }
    return createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false },
    });
}

export async function POST(req: NextRequest) {
    try {
        const auth = await verifySessionAndPermission(req, 'ops.driver');
        if (!auth.authorized) {
            return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: 401 });
        }

        const body = await req.json().catch(() => null);
        const plate = typeof body?.plate === 'string' ? body.plate.trim() : '';
        const odometer = Number(body?.odometer);

        if (!plate || !Number.isFinite(odometer) || odometer < 0) {
            return NextResponse.json(
                { error: 'Parámetros inválidos: se requiere placa y kilometraje numérico >= 0.' },
                { status: 400 }
            );
        }

        const supabaseAdmin = getSupabaseAdmin();
        const { data, error } = await supabaseAdmin
            .from('fleet_vehicles')
            .update({ current_odometer: Math.round(odometer) })
            .ilike('plate', plate)
            .select('id, plate, current_odometer');

        if (error) throw error;
        if (!data || data.length === 0) {
            return NextResponse.json({ error: `Vehículo con placa ${plate} no encontrado.` }, { status: 404 });
        }

        return NextResponse.json({ success: true, vehicle: data[0] }, { status: 200 });
    } catch (err: any) {
        console.error('[Driver Odometer API Error]:', err?.message || err);
        return NextResponse.json(
            { error: err?.message || 'Error interno al actualizar el kilometraje.' },
            { status: 500 }
        );
    }
}
