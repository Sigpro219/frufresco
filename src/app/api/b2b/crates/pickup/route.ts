import { NextResponse } from 'next/server';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
    try {
        const body = await request.json().catch(() => ({}));
        const clientId = String(body.clientId || '').trim();
        const quantity = Number(body.quantity);
        const notes = body.notes ? String(body.notes).trim().slice(0, 500) : '';

        if (!clientId || !Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
            return NextResponse.json(
                { error: 'La cantidad de canastillas debe ser un entero entre 1 y 500.' },
                { status: 400 }
            );
        }

        const access = await verifyB2BClientAccess(request, clientId, { requireOrderPermission: true });
        if (!access.ok) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }

        const { data, error } = await access.supabaseAdmin
            .from('customer_service_pqrs')
            .insert({
                client_id: access.effectiveProfileId,
                type: 'peticion',
                category: 'entrega',
                priority: quantity > 20 ? 'urgent' : 'normal',
                status: 'pending',
                subject: `Solicitud Recogida de Canastillas (${quantity} und.)`,
                description: `Cliente solicita recogida de ${quantity} canastillas vacías. ${notes}`.trim(),
            })
            .select('id')
            .single();

        if (error || !data) {
            console.error('Error radicando recogida de canastillas:', error);
            return NextResponse.json(
                { error: error?.message || 'No se pudo registrar la solicitud de recogida.' },
                { status: 500 }
            );
        }

        return NextResponse.json({ success: true, id: data.id }, { status: 201 });
    } catch (err: any) {
        console.error('Error inesperado en POST /api/b2b/crates/pickup:', err);
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/crates/pickup',
            route: '/api/b2b/crates/pickup',
            error: err,
        });
        return NextResponse.json({ error: err.message || 'Error interno', traceCode }, { status: 500 });
    }
}
