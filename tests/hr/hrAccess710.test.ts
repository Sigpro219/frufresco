import test from 'node:test';
import assert from 'node:assert/strict';
import type { SystemRoleConfig } from '../../src/lib/audit/governancePolicy';
import {
    buildAccessOnboardingMessage,
    buildAssignableRolesCatalog,
    canActorAssignRole,
    canActorManageTargetProfile,
    escapeIlikePattern,
    generateTemporaryPassword,
    isClientRole,
    isPrivilegedRole,
    resolveCanonicalRole,
    resolveRequestOrigin,
} from '../../src/lib/hr/hrAccessPolicy';

const SAMPLE_SYSTEM_ROLES: SystemRoleConfig[] = [
    { value: 'admin', label: 'Administrador Principal', permissions: ['*'] },
    { value: 'sys_admin', label: 'Superadmin Sistema', permissions: ['+*'] },
    { value: 'LIDER DE CARTERA', label: 'Líder de Cartera', permissions: ['billing.read'] },
    { value: 'SERVICIO AL CLIENTE', label: 'Servicio al Cliente', permissions: ['orders.read'] },
    { value: 'JEFE DE TALENTO HUMANO', label: 'Jefe de Talento Humano', permissions: ['admin.hr.manager'] },
];

test('GC-710.1/710.2: isPrivilegedRole & isClientRole detectan roles privilegiados y de clientes', () => {
    assert.equal(isPrivilegedRole('admin', SAMPLE_SYSTEM_ROLES), true);
    assert.equal(isPrivilegedRole('SYS_ADMIN', SAMPLE_SYSTEM_ROLES), true);
    assert.equal(isPrivilegedRole('super_admin', SAMPLE_SYSTEM_ROLES), true);
    assert.equal(
        isPrivilegedRole('GOBERNANZA', [{ value: 'GOBERNANZA', permissions: ['admin.dashboard.governance'] }]),
        true
    );
    assert.equal(isPrivilegedRole('COMPRADOR', SAMPLE_SYSTEM_ROLES), false);

    assert.equal(isClientRole('b2b_client'), true);
    assert.equal(isClientRole('b2c_client'), true);
    assert.equal(isClientRole('client'), true);
    assert.equal(isClientRole(''), true);
    assert.equal(isClientRole('COMPRADOR'), false);
});

test('GC-710.1/710.2: canActorAssignRole permite operativos a manager pero bloquea admin/sys_admin y clientes', () => {
    assert.deepEqual(canActorAssignRole('manager', 'COMPRADOR', SAMPLE_SYSTEM_ROLES), { ok: true });
    assert.deepEqual(canActorAssignRole('manager', 'SERVICIO AL CLIENTE', SAMPLE_SYSTEM_ROLES), { ok: true });

    const managerAdmin = canActorAssignRole('manager', 'admin', SAMPLE_SYSTEM_ROLES);
    assert.equal(managerAdmin.ok, false);
    if (!managerAdmin.ok) assert.equal(managerAdmin.status, 403);

    const managerSysAdmin = canActorAssignRole('manager', 'sys_admin', SAMPLE_SYSTEM_ROLES);
    assert.equal(managerSysAdmin.ok, false);
    if (!managerSysAdmin.ok) assert.equal(managerSysAdmin.status, 403);

    const clientAssign = canActorAssignRole('admin', 'b2b_client', SAMPLE_SYSTEM_ROLES);
    assert.equal(clientAssign.ok, false);
    if (!clientAssign.ok) assert.equal(clientAssign.status, 422);

    const assistantAssign = canActorAssignRole('assistant', 'COMPRADOR', SAMPLE_SYSTEM_ROLES);
    assert.equal(assistantAssign.ok, false);
    if (!assistantAssign.ok) assert.equal(assistantAssign.status, 403);

    assert.deepEqual(canActorAssignRole('admin', 'admin', SAMPLE_SYSTEM_ROLES), { ok: true });
    assert.deepEqual(canActorAssignRole('admin', 'sys_admin', SAMPLE_SYSTEM_ROLES), { ok: true });
});

test('GC-710.2/710.5: canActorManageTargetProfile protege cuentas admin y previene auto-lockout', () => {
    // Manager cannot touch admin/sys_admin profiles
    const mgrOnAdmin = canActorManageTargetProfile({
        actorHrRole: 'manager',
        actorUserId: 'dilann-1',
        targetProfile: { id: 'admin-1', role: 'admin', is_active: true },
        systemRoles: SAMPLE_SYSTEM_ROLES,
        activeAdminCount: 2,
        action: 'reset_password',
    });
    assert.equal(mgrOnAdmin.ok, false);
    if (!mgrOnAdmin.ok) assert.equal(mgrOnAdmin.status, 403);

    // Manager can manage operational profiles
    assert.deepEqual(
        canActorManageTargetProfile({
            actorHrRole: 'manager',
            actorUserId: 'dilann-1',
            targetProfile: { id: 'op-1', role: 'COMPRADOR', is_active: true },
            systemRoles: SAMPLE_SYSTEM_ROLES,
            activeAdminCount: 1,
            action: 'set_active',
            nextIsActive: false,
        }),
        { ok: true }
    );

    // Admin cannot suspend or degrade self
    const selfSuspend = canActorManageTargetProfile({
        actorHrRole: 'admin',
        actorUserId: 'admin-1',
        targetProfile: { id: 'admin-1', role: 'admin', is_active: true },
        systemRoles: SAMPLE_SYSTEM_ROLES,
        activeAdminCount: 2,
        action: 'set_active',
        nextIsActive: false,
    });
    assert.equal(selfSuspend.ok, false);

    // Admin cannot suspend last active admin
    const lastAdminSuspend = canActorManageTargetProfile({
        actorHrRole: 'admin',
        actorUserId: 'admin-1',
        targetProfile: { id: 'admin-2', role: 'sys_admin', is_active: true },
        systemRoles: SAMPLE_SYSTEM_ROLES,
        activeAdminCount: 1,
        action: 'set_active',
        nextIsActive: false,
    });
    assert.equal(lastAdminSuspend.ok, false);

    // Admin CAN suspend another admin if activeAdminCount >= 2
    assert.deepEqual(
        canActorManageTargetProfile({
            actorHrRole: 'admin',
            actorUserId: 'admin-1',
            targetProfile: { id: 'admin-2', role: 'sys_admin', is_active: true },
            systemRoles: SAMPLE_SYSTEM_ROLES,
            activeAdminCount: 2,
            action: 'set_active',
            nextIsActive: false,
        }),
        { ok: true }
    );
});

test('GC-710.1: buildAssignableRolesCatalog deduplica, excluye clientes y oculta roles admin a manager', () => {
    const managerRoles = buildAssignableRolesCatalog(
        'manager',
        SAMPLE_SYSTEM_ROLES,
        ['COMPRADOR', 'servicio al cliente', 'b2b_client', 'admin'],
        'LIDER DE INVENTARIO'
    );
    const values = managerRoles.map((r) => r.value);
    assert.equal(values.includes('admin'), false);
    assert.equal(values.includes('sys_admin'), false);
    assert.equal(values.includes('b2b_client'), false);
    assert.equal(values.includes('SERVICIO AL CLIENTE'), true);
    assert.equal(values.filter((v) => v.toLowerCase() === 'servicio al cliente').length, 1);
    assert.equal(values.includes('COMPRADOR'), true);
    assert.equal(values.includes('LIDER DE INVENTARIO'), true);

    const adminRoles = buildAssignableRolesCatalog('admin', SAMPLE_SYSTEM_ROLES, ['COMPRADOR']);
    assert.equal(adminRoles.some((r) => r.value === 'admin'), true);
    assert.equal(adminRoles.some((r) => r.value === 'sys_admin'), true);
});

test('GC-710.1: generateTemporaryPassword, resolveCanonicalRole, escapeIlikePattern y onboarding message', () => {
    const p1 = generateTemporaryPassword();
    const p2 = generateTemporaryPassword();
    assert.equal(p1.length, 12);
    assert.equal(/[A-Z]/.test(p1), true);
    assert.equal(/[a-z]/.test(p1), true);
    assert.equal(/[0-9]/.test(p1), true);
    assert.equal(/[!@#$%&*]/.test(p1), true);
    assert.notEqual(p1, p2);

    assert.equal(resolveCanonicalRole('servicio al cliente', SAMPLE_SYSTEM_ROLES), 'SERVICIO AL CLIENTE');
    assert.equal(resolveCanonicalRole('COMPRADOR', SAMPLE_SYSTEM_ROLES), 'COMPRADOR');
    assert.equal(escapeIlikePattern('user_100%@frufresco.co'), 'user\\_100\\%@frufresco.co');

    const req = new Request('http://localhost:3001/api/hr/collaborators/1/access', {
        headers: { host: 'localhost:3001' },
    });
    const origin = resolveRequestOrigin(req);
    assert.equal(origin, 'http://localhost:3001');

    const msg = buildAccessOnboardingMessage({
        contactName: 'CLAUDIA LEAL',
        email: 'claudia@frufresco.co',
        temporaryPassword: p1,
        origin,
    });
    assert.equal(msg.includes('http://localhost:3001/login'), true);
    assert.equal(msg.includes('claudia@frufresco.co'), true);
    assert.equal(msg.includes(p1), true);
});
