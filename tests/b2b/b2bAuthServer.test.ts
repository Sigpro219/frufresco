import test from 'node:test';
import assert from 'node:assert/strict';
import { isStaffB2BAuthorized } from '../../src/lib/b2b/b2bAuthServer';

test('GC-B2B-4a: isStaffB2BAuthorized accepts admin, sys_admin, LIDER DE CARTERA and COORDINADOR ADMINISTRATIVO case-insensitively', () => {
    assert.equal(isStaffB2BAuthorized({ role: 'admin' }), true);
    assert.equal(isStaffB2BAuthorized({ role: 'SYS_ADMIN' }), true);
    assert.equal(isStaffB2BAuthorized({ role: 'LIDER DE CARTERA' }), true);
    assert.equal(isStaffB2BAuthorized({ role: 'lider de cartera' }), true);
    assert.equal(isStaffB2BAuthorized({ role: 'COORDINADOR ADMINISTRATIVO' }), true);
});

test('GC-B2B-4b: isStaffB2BAuthorized respects custom_permissions allow and explicit deny (-)', () => {
    assert.equal(isStaffB2BAuthorized({ role: 'vendedor', custom_permissions: ['admin.commercial.b2b_access'] }), true);
    assert.equal(isStaffB2BAuthorized({ role: 'vendedor', custom_permissions: ['admin.clients'] }), true);
    assert.equal(isStaffB2BAuthorized({ role: 'vendedor', custom_permissions: ['admin.clients', '-admin.commercial.b2b_access'] }), false);
    assert.equal(isStaffB2BAuthorized({ role: 'b2b_client', custom_permissions: [] }), false);
    assert.equal(isStaffB2BAuthorized(null), false);
});
