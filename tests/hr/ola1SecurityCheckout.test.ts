import test from 'node:test';
import assert from 'node:assert/strict';
import { checkUserPermission } from '../../src/lib/auth/permissionUtils';
import { calculateCollaboratorCheckoutPricing } from '../../src/lib/hr/collaboratorCheckoutPricing';
import { STOREFRONT_CRATE_PRODUCT_ID } from '../../src/lib/storefront/storefrontContracts';

test('Ola 1 RBAC: prohibida herencia bidireccional en admin.hr y wildcard * en admin.hr.*', () => {
    const legacyHrProfile = { role: 'OPERATIONS', custom_permissions: ['+admin.hr'] };
    assert.equal(checkUserPermission(legacyHrProfile, 'admin.hr.manager'), false);
    assert.equal(checkUserPermission(legacyHrProfile, 'admin.hr.assistant'), false);
    assert.equal(checkUserPermission(legacyHrProfile, 'admin.hr.auditor'), false);

    const wildcardProfile = { role: 'OPERATIONS', custom_permissions: ['*', 'a*', 'admin*', 'admin.*', 'admin'] };
    assert.equal(checkUserPermission(wildcardProfile, 'admin.hr.manager'), false);
    assert.equal(checkUserPermission(wildcardProfile, 'admin.hr.assistant'), false);
    assert.equal(checkUserPermission(wildcardProfile, 'admin.hr.auditor'), false);

    const explicitDenyHr = { role: 'JEFE DE TALENTO HUMANO', custom_permissions: ['+admin.hr.manager', '-admin.hr.*'] };
    assert.equal(checkUserPermission(explicitDenyHr, 'admin.hr.manager'), false);

    const assistantProfile = { role: 'AUXILIAR DE TALENTO HUMANO', custom_permissions: ['+admin.hr.assistant'] };
    assert.equal(checkUserPermission(assistantProfile, 'admin.hr.assistant'), true);
    assert.equal(checkUserPermission(assistantProfile, 'admin.hr.manager'), false);
    assert.equal(checkUserPermission(assistantProfile, 'admin.hr'), false);
    assert.equal(checkUserPermission(assistantProfile, 'admin'), false);

    const expiredOvertime = {
        role: 'AUXILIAR DE TALENTO HUMANO',
        custom_permissions: ['+admin.hr.assistant', '+admin.hr.overtime.approve#until:2020-01-01T00:00:00Z'],
    };
    assert.equal(checkUserPermission(expiredOvertime, 'admin.hr.overtime.approve'), false);

    const activeAdmin = { role: 'SYS_ADMIN', custom_permissions: [] };
    assert.equal(checkUserPermission(activeAdmin, 'admin.hr.manager'), true);
});

test('Ola 1 GC-03: Checkout Colaborador $151.000 bruto -> envío $0, 5% dto = $143.450, canastillas excluidas', () => {
    const res = calculateCollaboratorCheckoutPricing({
        items: [
            { productId: 'prod-1', quantity: 1, unitPrice: 151000, ivaRate: 0 },
            { productId: STOREFRONT_CRATE_PRODUCT_ID, quantity: 1, unitPrice: 15000, ivaRate: 0 },
        ],
        fulfillmentMode: 'delivery',
        employeeFreeShippingMin: 150000,
        employeeDeliveryFee: 5000,
        discountPct: 5,
    });

    assert.equal(res.grossFoodTotal, 151000);
    assert.equal(res.freeShippingApplied, true);
    assert.equal(res.deliveryFee, 0);
    assert.equal(res.roundedNetFoodTotal, 143450);
    assert.equal(res.cratesDepositTotal, 15000);
    assert.equal(res.subtotal, 158450);
    assert.equal(res.total, res.subtotal + res.deliveryFee);
});

test('Ola 1 Checkout: pedido $100.000 bruto domicilio aplica flete $5.000 y redondeo Math.floor múltiplo 50', () => {
    const res = calculateCollaboratorCheckoutPricing({
        items: [{ productId: 'prod-2', quantity: 1, unitPrice: 100000, ivaRate: 19 }],
        fulfillmentMode: 'delivery',
        employeeFreeShippingMin: 150000,
        employeeDeliveryFee: 5000,
        discountPct: 5,
    });

    assert.equal(res.freeShippingApplied, false);
    assert.equal(res.deliveryFee, 5000);
    assert.equal(res.roundedNetFoodTotal, 95000);
    assert.equal(res.total, 100000);
    assert.ok(res.informativeTaxTotal > 0);
});
