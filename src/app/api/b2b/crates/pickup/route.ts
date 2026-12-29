import { NextResponse } from 'next/server';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { isValidUuid } from '@/lib/b2b/b2bAccessRequests';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
    try {
        const body = await request.json().catch(() => ({}));
        const clientId = String(body.clientId || '').trim();
        const branchId = body.branchId ? String(body.branchId).trim() : '';
        const quantity = Number(body.quantity);
        const notes = body.notes ? String(body.notes).trim().slice(0, 500) : '';

        if (!clientId || !Number.isInteger(quantity) || quantity < 1) {
            return NextResponse.json(
                { error: 'La cantidad de canastillas debe ser un número entero mayor o igual a 1.' },
                { status: 400 }
            );
        }

        if (branchId && !isValidUuid(branchId)) {
            return NextResponse.json(
                { error: 'El identificador de sede no es válido.' },
                { status: 400 }
            );
        }

        const access = await verifyB2BClientAccess(request, clientId, {
            branchId: branchId || null,
            requireOrderPermission: false,
        });
        if (!access.ok) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }

        // Principio de menor privilegio: solo clientes con permiso de pedido o corporate_admin (nunca staff ni branch_buyer solo lectura)
        if (access.isStaffInspector || (!access.canOrder && access.b2bRole !== 'corporate_admin')) {
            return NextResponse.json(
                { error: 'Tu perfil es de solo lectura y no tiene permiso para radicar solicitudes de recogida.' },
                { status: 403 }
            );
        }

        // Si el usuario pidió explícitamente una branchId, jamás caer silenciosamente al perfil padre
        if (branchId && access.effectiveProfileId !== branchId) {
            return NextResponse.json(
                { error: 'No tienes autorización sobre la sucursal seleccionada para esta recogida.' },
                { status: 403 }
            );
        }

        const { data: targetProfile, error: profileErr } = await access.supabaseAdmin
            .from('profiles')
            .select('id, crate_balance')
            .eq('id', access.effectiveProfileId)
            .maybeSingle();

        if (profileErr || !targetProfile) {
            return NextResponse.json(
                { error: 'No fue posible verificar el saldo actual de canastillas.' },
                { status: 500 }
            );
        }

        const realBalance = Number(targetProfile.crate_balance || 0);
        if (realBalance <= 0) {
            return NextResponse.json(
                { error: 'La sede seleccionada no registra saldo pendiente de canastillas en custodia.' },
                { status: 400 }
            );
        }
        if (quantity > realBalance) {
            return NextResponse.json(
                { error: `La cantidad solicitada (${quantity}) supera el saldo en custodia (${realBalance} und.).` },
                { status: 400 }
            );
        }

        // Protección anti-duplicado (ventana 30 segundos)
        const thirtySecondsAgoIso = new Date(Date.now() - 30_000).toISOString();
        const { data: recentDup } = await access.supabaseAdmin
            .from('customer_service_pqrs')
            .select('id')
            .eq('client_id', access.effectiveProfileId)
            .eq('status', 'pending')
            .ilike('subject', 'Solicitud Recogida de Canastillas%')
            .gte('created_at', thirtySecondsAgoIso)
            .limit(1);

        if (recentDup && recentDup.length > 0) {
            return NextResponse.json(
                { error: 'Ya se radicó una solicitud de recogida hace unos segundos. Espera un momento antes de reintentar.' },
                { status: 409 }
            );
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
    } catch (err: unknown) {
        console.error('Error inesperado en POST /api/b2b/crates/pickup:', err);
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/crates/pickup',
            route: '/api/b2b/crates/pickup',
            error: err,
        });
        return NextResponse.json({ error: 'Error interno radicando solicitud', traceCode }, { status: 500 });
    }
}
