import { NextResponse } from 'next/server';
import { resolveAgreementPricingServer } from '@/lib/orders/resolveAgreementPricingServer';

export const revalidate = 0; // Dynamic route

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const clientId = searchParams.get('client_id');
    const deliveryDate = searchParams.get('delivery_date') || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    const orderDate = searchParams.get('order_date') || searchParams.get('orderDate') || null;
    const clientType = searchParams.get('client_type') || (clientId ? 'B2B' : 'B2C');

    const result = await resolveAgreementPricingServer(clientId, deliveryDate, clientType, orderDate);
    return NextResponse.json(result.data, { status: result.status });
}

export async function POST(request: Request) {
    try {
        const body = await request.json();
        const clientId = body.client_id;
        const deliveryDate = body.delivery_date || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
        const orderDate = body.order_date || body.orderDate || null;
        const clientType = body.client_type || (clientId ? 'B2B' : 'B2C');

        const result = await resolveAgreementPricingServer(clientId, deliveryDate, clientType, orderDate);
        return NextResponse.json(result.data, { status: result.status });
    } catch {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
}
