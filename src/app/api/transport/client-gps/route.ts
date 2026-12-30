import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { verifySessionAndPermission } from '@/lib/auth';
import { PICKING_PIPELINE_STATUSES } from '@/lib/constants';
import { classifyOrderGps } from '@/lib/transport/gpsHygiene';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';

const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');
const supabaseUrl = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL);
const supabaseServiceKey = sanitize(process.env.SUPABASE_SERVICE_ROLE_KEY);

const ClientGpsUpdateSchema = z
    .object({
        profileId: z.string().uuid().nullable().optional(),
        orderId: z.string().uuid().nullable().optional(),
        latitude: z.number().finite(),
        longitude: z.number().finite(),
        address: z.string().trim().max(300).optional(),
        updateAddress: z.boolean().optional().default(false),
    })
    .refine((data) => Boolean(data.profileId || data.orderId), {
        message: 'Se requiere profileId u orderId para actualizar coordenadas GPS.',
    });

export async function PATCH(request: Request) {
    try {
        const auth = await verifySessionAndPermission(request, 'admin.transport.edit');
        if (!auth.authorized) {
            return NextResponse.json(
                { error: auth.error || 'No autorizado para editar coordenadas GPS' },
                { status: 401 }
            );
        }

        const rawBody = await request.json().catch(() => null);
        const parsed = ClientGpsUpdateSchema.safeParse(rawBody);
        if (!parsed.success) {
            return NextResponse.json(
                {
                    error: parsed.error.issues[0]?.message || 'Payload inválido',
                    code: 'INVALID_PAYLOAD',
                },
                { status: 400 }
            );
        }

        const { profileId, orderId, latitude, longitude, address, updateAddress } = parsed.data;

        const gpsCheck = classifyOrderGps(latitude, longitude);
        if (gpsCheck.status !== 'valid') {
            return NextResponse.json(
                {
                    error: gpsCheck.reason || 'Coordenadas GPS inválidas o genéricas',
                    code: 'INVALID_GPS_COORDINATES',
                },
                { status: 422 }
            );
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey);

        if (profileId) {
            const profilePatch: Record<string, unknown> = {
                latitude,
                longitude,
            };
            if (updateAddress && address) {
                profilePatch.address = address;
            }
            const { error: profileError } = await supabase
                .from('profiles')
                .update(profilePatch)
                .eq('id', profileId);
            if (profileError) throw profileError;
        }

        const updatedIds = new Set<string>();

        if (profileId) {
            const { data: pipelineUpdated, error: pipelineError } = await supabase
                .from('orders')
                .update({ latitude, longitude })
                .eq('profile_id', profileId)
                .in('status', [...PICKING_PIPELINE_STATUSES])
                .is('assigned_route_id', null)
                .select('id');

            if (pipelineError) throw pipelineError;
            for (const row of pipelineUpdated || []) {
                if (row?.id) updatedIds.add(String(row.id));
            }
        }

        if (orderId && !updatedIds.has(orderId)) {
            const { data: singleUpdated, error: singleError } = await supabase
                .from('orders')
                .update({ latitude, longitude })
                .eq('id', orderId)
                .select('id');

            if (singleError) throw singleError;
            for (const row of singleUpdated || []) {
                if (row?.id) updatedIds.add(String(row.id));
            }
        }

        return NextResponse.json({
            success: true,
            profileId: profileId || null,
            updatedOrderIds: Array.from(updatedIds),
            latitude,
            longitude,
        });
    } catch (error: any) {
        console.error('Error updating client GPS:', error);
        try {
            await reportServerErrorToBlackBox({
                source: 'api',
                module: 'transport_client_gps',
                route: '/api/transport/client-gps',
                error,
            });
        } catch (_) {}
        return NextResponse.json(
            { error: error?.message || 'Error interno al actualizar coordenadas GPS' },
            { status: 500 }
        );
    }
}
