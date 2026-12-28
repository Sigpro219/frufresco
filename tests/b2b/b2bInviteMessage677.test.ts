import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_B2B_PORTAL_URL,
    buildB2BWelcomeMessage,
    buildB2BWhatsAppUrl,
    formatColombianWhatsAppNumber,
    resolveB2BPortalUrl,
} from '../../src/lib/b2b/b2bInviteMessage';

test('formatColombianWhatsAppNumber normalizes 10-digit and +57 Colombian mobile phones', () => {
    assert.equal(formatColombianWhatsAppNumber('312 377 8571'), '573123778571');
    assert.equal(formatColombianWhatsAppNumber('+57 321 4510705'), '573214510705');
    assert.equal(formatColombianWhatsAppNumber('0000000000'), '');
    assert.equal(formatColombianWhatsAppNumber('1234567890'), '');
    assert.equal(formatColombianWhatsAppNumber('6014567890'), '');
    assert.equal(formatColombianWhatsAppNumber('571234567890'), '');
    assert.equal(formatColombianWhatsAppNumber('.'), '');
    assert.equal(formatColombianWhatsAppNumber('12345'), '');
    assert.equal(formatColombianWhatsAppNumber(null), '');
});

test('resolveB2BPortalUrl returns clean origin without secrets or query params', () => {
    assert.equal(resolveB2BPortalUrl(), DEFAULT_B2B_PORTAL_URL);
    assert.equal(resolveB2BPortalUrl('https://frufresco.co/b2b/dashboard?pwd=secret#hash'), 'https://frufresco.co');
    assert.equal(resolveB2BPortalUrl('javascript:alert(1)'), DEFAULT_B2B_PORTAL_URL);
});

test('buildB2BWelcomeMessage formats new_access, linked_existing, and password_reset modes', () => {
    const newAccessMsg = buildB2BWelcomeMessage({
        companyName: 'CESAP',
        contactName: 'Jeniffer Bernal',
        email: 'cesap.economato@policia.gov.co',
        b2bRole: 'branch_buyer',
        mode: 'new_access',
        temporaryPassword: 'Cesap2026*',
    });
    assert.match(newAccessMsg, /Hola Jeniffer Bernal/);
    assert.match(newAccessMsg, /Admin de Sucursal \(Pedidos\)/);
    assert.match(newAccessMsg, /Contraseña temporal: Cesap2026\*/);
    assert.match(newAccessMsg, /no necesitas confirmar por correo/);

    const linkedMsg = buildB2BWelcomeMessage({
        companyName: 'CENTRO SOCIAL DE AGENTES',
        email: 'cesap.economato@policia.gov.co',
        b2bRole: 'corporate_admin',
        mode: 'linked_existing',
    });
    assert.match(linkedMsg, /Superadmin Matriz \(Solo Lectura\)/);
    assert.doesNotMatch(linkedMsg, /Contraseña temporal:/);
    assert.match(linkedMsg, /contraseña actual/);

    const resetMsg = buildB2BWelcomeMessage({
        companyName: 'CESAP',
        email: 'cesap.economato@policia.gov.co',
        b2bRole: 'branch_buyer',
        mode: 'password_reset',
        temporaryPassword: 'NuevaClave99',
    });
    assert.match(resetMsg, /Nueva contraseña temporal: NuevaClave99/);
});

test('buildB2BWhatsAppUrl uses 57 prefix when phone is valid and falls back without phone', () => {
    const withPhone = buildB2BWhatsAppUrl('312 377 8571', 'Hola mundo');
    assert.equal(withPhone, 'https://wa.me/573123778571?text=Hola%20mundo');

    const withoutPhone = buildB2BWhatsAppUrl('.', 'Hola mundo');
    assert.equal(withoutPhone, 'https://wa.me/?text=Hola%20mundo');
});
