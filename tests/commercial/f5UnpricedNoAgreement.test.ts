import test from 'node:test';
import assert from 'node:assert/strict';
import { isGiftRemissionProfile } from '../../src/lib/commercial/giftRemissionGuard';
import { isOrderUnpricedOffAgreement, type BillingParentProfileInfo } from '../../src/lib/commercial/billingOrderUtils';
import { FAMILIA_CORTES_CORPORATIVO_ID } from '../../src/lib/pricingUtils';

test('F5: isGiftRemissionProfile detecta obsequios/muestras por perfil propio y matriz padre', () => {
    assert.equal(isGiftRemissionProfile({ company_name: 'Sede Norte' }, { company_name: 'MATRIZ OBSEQUIOS' }), true);
    assert.equal(isGiftRemissionProfile({ company_name: 'Cliente Obsequio Especial' }), true);
    assert.equal(isGiftRemissionProfile({ company_name: 'Muestras Comerciales' }), true);
    assert.equal(isGiftRemissionProfile({ pricing_model_id: FAMILIA_CORTES_CORPORATIVO_ID }), true);
    assert.equal(isGiftRemissionProfile({ document_type: 'gift_remission' }), true);
    assert.equal(isGiftRemissionProfile({ company_name: 'RESTAURANTE NORMAL SAS', document_type: 'invoice' }), false);
});

test('F5: isOrderUnpricedOffAgreement atrapa B2B sin marcadores con ítem $0 (defensa en profundidad)', () => {
    const order = {
        id: 'ord-1',
        type: 'b2b',
        admin_notes: 'Pedido normal',
        logistics_data: {},
        profiles: { id: 'p-1', role: 'b2b_client', company_name: 'HOTEL PRUEBA SAS', document_type: 'invoice' },
        order_items: [{ id: 'i-1', unit_price: 0 }],
    };
    assert.equal(isOrderUnpricedOffAgreement(order), true);
});

test('F5: isOrderUnpricedOffAgreement ignora B2C, MATRIZ OBSEQUIOS, reposiciones, consumo abierto y órdenes ya valorizadas', () => {
    const parentsMap = new Map<string, BillingParentProfileInfo>([
        ['mat-obs', { id: 'mat-obs', company_name: 'MATRIZ OBSEQUIOS', document_type: 'gift_remission' }],
    ]);

    assert.equal(
        isOrderUnpricedOffAgreement({
            id: 'ord-b2c',
            type: 'b2c',
            profiles: { id: 'c1', role: 'b2c_client', company_name: 'Juan Perez' },
            order_items: [{ id: 'i1', unit_price: 0 }],
        }),
        false
    );

    assert.equal(
        isOrderUnpricedOffAgreement(
            {
                id: 'ord-obs',
                type: 'b2b',
                profiles: { id: 'c2', role: 'b2b_client', company_name: 'Sede Regalo', parent_id: 'mat-obs' },
                order_items: [{ id: 'i2', unit_price: 0 }],
            },
            parentsMap
        ),
        false
    );

    assert.equal(
        isOrderUnpricedOffAgreement({
            id: 'ord-rep',
            type: 'b2b',
            origin_source: 'customer_service',
            logistics_data: { is_replacement: true },
            profiles: { id: 'c3', role: 'b2b_client', company_name: 'RESTAURANTE SAS' },
            order_items: [{ id: 'i3', unit_price: 0 }],
        }),
        false
    );

    assert.equal(
        isOrderUnpricedOffAgreement({
            id: 'ord-open',
            type: 'b2b',
            admin_notes: '[CONSUMO ABIERTO / PENDIENTE LIQUIDACIÓN A COSTO VIGENTE]',
            profiles: { id: 'c4', role: 'b2b_client', company_name: 'CASINO SAS' },
            order_items: [{ id: 'i4', unit_price: 0 }],
        }),
        false
    );

    assert.equal(
        isOrderUnpricedOffAgreement({
            id: 'ord-priced',
            type: 'b2b',
            admin_notes: '[DESPACHADO SIN PRECIO]',
            logistics_data: { is_off_agreement_split: true, off_agreement_priced: true },
            profiles: { id: 'c5', role: 'b2b_client', company_name: 'HOTEL SAS' },
            order_items: [{ id: 'i5', unit_price: 4500 }],
        }),
        false
    );
});
