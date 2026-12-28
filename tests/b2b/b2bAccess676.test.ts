import test from 'node:test';
import assert from 'node:assert/strict';
import {
    extractProfileEmails,
    isValidUuid,
    matchB2BAccessRequest,
    normalizeCoPhone,
    normalizeEmail,
    type B2BProfileCandidate,
} from '../../src/lib/b2b/b2bAccessRequests';

test('normalizeEmail normalizes whitespace and case', () => {
    assert.equal(normalizeEmail('  Compras@HotelParque.CO  '), 'compras@hotelparque.co');
    assert.equal(normalizeEmail(null), '');
});

test('extractProfileEmails parses primary and additional billing emails', () => {
    assert.deepEqual(
        extractProfileEmails('facturacion@cliente.co', ['pagos@cliente.co', ' FACTURACION@CLIENTE.CO ']),
        ['facturacion@cliente.co', 'pagos@cliente.co']
    );
    assert.deepEqual(
        extractProfileEmails('a@b.co', 'c@d.co; e@f.co, invalid'),
        ['a@b.co', 'c@d.co', 'e@f.co']
    );
});

test('normalizeCoPhone handles Colombian mobile and landline formats safely', () => {
    assert.equal(normalizeCoPhone('+57 310 555 1234'), '3105551234');
    assert.equal(normalizeCoPhone('576017420000'), '6017420000');
    assert.equal(normalizeCoPhone('310-555-1234'), '3105551234');
    assert.equal(normalizeCoPhone('7420000'), '7420000');
    assert.equal(normalizeCoPhone('12345'), null);
    assert.equal(normalizeCoPhone('57310555123499'), null);
});

test('isValidUuid validates strict UUID format', () => {
    assert.equal(isValidUuid('550e8400-e29b-41d4-a716-446655440000'), true);
    assert.equal(isValidUuid('not-a-uuid'), false);
    assert.equal(isValidUuid(''), false);
});

test('matchB2BAccessRequest matches same profile for both and never crosses branches', () => {
    const profiles: B2BProfileCandidate[] = [
        {
            id: '00000000-0000-4000-8000-000000000001',
            role: 'b2b_client',
            is_active: true,
            is_corporate_parent: true,
            company_name: 'Hotel Parque 93',
            email: 'compras@hotelparque.co',
            phone: '3101111111',
        },
        {
            id: '00000000-0000-4000-8000-000000000002',
            role: 'b2b_client',
            is_active: true,
            is_corporate_parent: false,
            company_name: 'Restaurante Norte',
            email: 'norte@restaurante.co',
            phone: '3202222222',
        },
        {
            id: '00000000-0000-4000-8000-000000000003',
            role: 'b2b_client',
            is_active: false,
            company_name: 'Inactivo SAS',
            email: 'inactivo@test.co',
            phone: '3009999999',
        },
        {
            id: '00000000-0000-4000-8000-000000000004',
            role: 'b2c_client',
            is_active: true,
            company_name: 'Hogar',
            email: 'hogar@test.co',
            phone: '3154444444',
        },
    ];

    // Email from profile 1 + phone from profile 2 must NOT combine into 'both'
    const crossBranch = matchB2BAccessRequest(
        { email: 'compras@hotelparque.co', phone: '3202222222', companyHint: 'Hotel Parque' },
        profiles
    );
    assert.ok(crossBranch);
    assert.equal(crossBranch.matchType, 'email');
    assert.equal(crossBranch.profile.id, '00000000-0000-4000-8000-000000000001');

    // Exact match on both for profile 2
    const exactBoth = matchB2BAccessRequest(
        { email: 'norte@restaurante.co', phone: '+57 320 222 2222' },
        profiles
    );
    assert.ok(exactBoth);
    assert.equal(exactBoth.matchType, 'both');
    assert.equal(exactBoth.profile.id, '00000000-0000-4000-8000-000000000002');

    // Inactive and b2c_client are excluded
    assert.equal(
        matchB2BAccessRequest({ email: 'inactivo@test.co', phone: '3009999999' }, profiles),
        null
    );
    assert.equal(
        matchB2BAccessRequest({ email: 'hogar@test.co', phone: '3154444444' }, profiles),
        null
    );
});
