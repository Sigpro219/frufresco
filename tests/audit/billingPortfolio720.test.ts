import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
    BILLING_LEGACY_TOKENS,
    BILLING_SUBPROCESS_KEYS,
    BILLING_VIEW_KEYS,
    PORTFOLIO_SUBPROCESS_KEYS,
    PORTFOLIO_VIEW_KEYS,
    checkBillingPermission,
    isBillingRuleActive,
} from '../../src/lib/billing/billingPermissions';
import {
    PERMISSION_MATRIX_ROWS,
    applyMatrixRowChange,
    applyRoleTemplateMatrixChange,
    evaluateMatrixRow,
    extractPassthroughTokens,
    resetMatrixRowToRole,
} from '../../src/lib/audit/permissionMatrixModel';
import { resolveEffectiveNavItems } from '../../src/lib/audit/effectiveNav';

test('GC-720.1: Matriz RBAC desacopla Facturación (4) y Cartera (3) con cero passthrough legacy y cero lockout', () => {
    assert.equal(PERMISSION_MATRIX_ROWS.length, 29);

    const billingRow = PERMISSION_MATRIX_ROWS.find((r) => r.id === 'admin.commercial.billing');
    const portfolioRow = PERMISSION_MATRIX_ROWS.find((r) => r.id === 'admin.commercial.portfolio');
    const commercialRow = PERMISSION_MATRIX_ROWS.find((r) => r.id === 'admin.commercial');

    assert.ok(billingRow && portfolioRow && commercialRow);
    assert.equal(billingRow.kind, 'subprocesses_view_edit');
    assert.equal(portfolioRow.kind, 'subprocesses_view_edit');
    assert.equal(billingRow.subScopes?.length, 4);
    assert.equal(portfolioRow.subScopes?.length, 3);

    // Tokens legacy y canónicos son gestionados por la matriz (cero fuga en extractPassthroughTokens)
    const passthrough = extractPassthroughTokens([
        ...BILLING_LEGACY_TOKENS,
        'admin.commercial.billing',
        'admin.commercial.billing.invoicing',
        'admin.commercial.billing.portfolio',
        'admin.commercial.billing.config',
        'custom.external.flag',
    ]);
    assert.deepEqual(passthrough, ['custom.external.flag']);

    // Cero lockout para plantilla con legacy 'billing' o 'admin.commercial.billing'
    const legacyRoles = [
        { value: 'LIDER DE CARTERA', permissions: ['admin.commercial.billing.portfolio'] },
        { value: 'MIXTO_LEGACY', permissions: ['billing'] },
    ];

    assert.equal(
        checkBillingPermission({ role: 'LIDER DE CARTERA', custom_permissions: [] }, `${PORTFOLIO_SUBPROCESS_KEYS.creditPolicy}.edit`, legacyRoles),
        true
    );
    assert.equal(
        checkBillingPermission({ role: 'LIDER DE CARTERA', custom_permissions: [] }, `${BILLING_SUBPROCESS_KEYS.operations}.view`, legacyRoles),
        false
    );
    assert.equal(
        checkBillingPermission({ role: 'MIXTO_LEGACY', custom_permissions: [] }, `${BILLING_SUBPROCESS_KEYS.radian}.edit`, legacyRoles),
        true
    );

    // Negar .view bloquea .edit
    assert.equal(
        checkBillingPermission(
            { role: 'MIXTO_LEGACY', custom_permissions: [`-${PORTFOLIO_SUBPROCESS_KEYS.ledger}.view`] },
            `${PORTFOLIO_SUBPROCESS_KEYS.ledger}.edit`,
            legacyRoles
        ),
        false
    );

    // Apagar Facturación sobre rol con 'billing' jamás emite -admin.commercial.billing ni -billing y deja Cartera viva
    const afterTurnOffBilling = applyMatrixRowChange({
        currentCustomPerms: [],
        role: 'MIXTO_LEGACY',
        rolesConfig: legacyRoles,
        row: billingRow,
        nextLevel: 'none',
    });
    assert.equal(afterTurnOffBilling.includes('-admin.commercial.billing'), false);
    assert.equal(afterTurnOffBilling.includes('-billing'), false);
    assert.equal(
        checkBillingPermission(
            { role: 'MIXTO_LEGACY', custom_permissions: afterTurnOffBilling },
            `${PORTFOLIO_SUBPROCESS_KEYS.ledger}.edit`,
            legacyRoles
        ),
        true
    );
    assert.equal(
        checkBillingPermission(
            { role: 'MIXTO_LEGACY', custom_permissions: afterTurnOffBilling },
            `${BILLING_SUBPROCESS_KEYS.operations}.view`,
            legacyRoles
        ),
        false
    );

    // Encender cualquier subproceso de Facturación o Cartera jamás enciende Comercial
    const evalComm = evaluateMatrixRow(
        commercialRow,
        { role: 'LIDER DE CARTERA', custom_permissions: [] },
        legacyRoles
    );
    assert.equal(evalComm.level, 'none');

    // Reset y Template emit
    const downgraded = applyMatrixRowChange({
        currentCustomPerms: [],
        role: 'LIDER DE CARTERA',
        rolesConfig: legacyRoles,
        row: portfolioRow,
        nextLevel: 'access',
        nextSubScopeLevels: {
            [PORTFOLIO_SUBPROCESS_KEYS.ledger]: 'view',
            [PORTFOLIO_SUBPROCESS_KEYS.dossiers]: 'edit',
            [PORTFOLIO_SUBPROCESS_KEYS.creditPolicy]: 'edit',
        },
    });
    assert.ok(downgraded.includes(`-${PORTFOLIO_SUBPROCESS_KEYS.ledger}.edit`));
    const resetBack = resetMatrixRowToRole({
        currentCustomPerms: downgraded,
        role: 'LIDER DE CARTERA',
        rolesConfig: legacyRoles,
        row: portfolioRow,
    });
    assert.deepEqual(resetBack, []);

    const tpl = applyRoleTemplateMatrixChange({
        currentRolePerms: [],
        row: portfolioRow,
        nextLevel: 'access',
        nextSubScopeLevels: {
            [PORTFOLIO_SUBPROCESS_KEYS.ledger]: 'view',
            [PORTFOLIO_SUBPROCESS_KEYS.dossiers]: 'none',
            [PORTFOLIO_SUBPROCESS_KEYS.creditPolicy]: 'edit',
        },
    });
    assert.deepEqual(tpl.sort(), [
        `${PORTFOLIO_SUBPROCESS_KEYS.creditPolicy}.edit`,
        `${PORTFOLIO_SUBPROCESS_KEYS.creditPolicy}.view`,
        `${PORTFOLIO_SUBPROCESS_KEYS.ledger}.view`,
    ]);
});

test('GC-720.2: Aislamiento real .view vs .edit, fail-closed en #until y gates exactos en 6 APIs', () => {
    const viewOnlyProfile = {
        role: 'ANALISTA',
        custom_permissions: [
            `+${PORTFOLIO_SUBPROCESS_KEYS.ledger}.view`,
            `+${BILLING_SUBPROCESS_KEYS.operations}.view`,
            `+${BILLING_SUBPROCESS_KEYS.config}.view`,
        ],
    };

    assert.equal(checkBillingPermission(viewOnlyProfile, `${PORTFOLIO_SUBPROCESS_KEYS.ledger}.view`, []), true);
    assert.equal(checkBillingPermission(viewOnlyProfile, `${PORTFOLIO_SUBPROCESS_KEYS.ledger}.edit`, []), false);
    assert.equal(checkBillingPermission(viewOnlyProfile, `${BILLING_SUBPROCESS_KEYS.operations}.view`, []), true);
    assert.equal(checkBillingPermission(viewOnlyProfile, `${BILLING_SUBPROCESS_KEYS.operations}.edit`, []), false);
    assert.equal(checkBillingPermission(viewOnlyProfile, `${BILLING_SUBPROCESS_KEYS.config}.view`, []), true);
    assert.equal(checkBillingPermission(viewOnlyProfile, `${BILLING_SUBPROCESS_KEYS.config}.edit`, []), false);

    // Fail-closed para fechas malformadas o imposibles
    assert.equal(isBillingRuleActive(`-${PORTFOLIO_SUBPROCESS_KEYS.ledger}.view#until:2026-02-31`, true), true);
    assert.equal(isBillingRuleActive(`+${PORTFOLIO_SUBPROCESS_KEYS.ledger}.edit#until:2026-02-31`, false), false);
    assert.equal(isBillingRuleActive(`-${PORTFOLIO_SUBPROCESS_KEYS.ledger}.view#until:bad-date`, true), true);
    assert.equal(isBillingRuleActive(`+${PORTFOLIO_SUBPROCESS_KEYS.ledger}.edit#until:bad-date`, false), false);

    // Verificación estática de gates en las 6 rutas API
    const paymentsSrc = fs.readFileSync(path.resolve('src/app/api/commercial/billing/payments/route.ts'), 'utf8');
    assert.ok(paymentsSrc.includes('admin.commercial.billing.portfolio.ledger.view'));
    assert.ok(paymentsSrc.includes('admin.commercial.billing.portfolio.ledger.edit'));

    const importWoSrc = fs.readFileSync(path.resolve('src/app/api/commercial/billing/payments/import-wo/route.ts'), 'utf8');
    assert.ok(importWoSrc.includes('admin.commercial.billing.portfolio.ledger.edit'));

    const assignSrc = fs.readFileSync(path.resolve('src/app/api/commercial/billing/assign-off-agreement-prices/route.ts'), 'utf8');
    assert.ok(assignSrc.includes('admin.commercial.billing.invoicing.operations.view'));
    assert.ok(assignSrc.includes('admin.commercial.billing.invoicing.operations.edit'));
    assert.ok(assignSrc.includes('admin.commercial.agreements'));
    assert.ok(assignSrc.includes('admin.commercial.cost-matrix'));

    const liquidateSrc = fs.readFileSync(path.resolve('src/app/api/commercial/billing/liquidate-open-order/route.ts'), 'utf8');
    assert.ok(liquidateSrc.includes('admin.commercial.billing.invoicing.operations.edit'));
    assert.ok(liquidateSrc.includes('admin.commercial.agreements'));

    const resolveAuditSrc = fs.readFileSync(path.resolve('src/app/api/commercial/billing/resolve-price-audit/route.ts'), 'utf8');
    assert.ok(resolveAuditSrc.includes('admin.commercial.billing.invoicing.operations.edit'));
    assert.ok(resolveAuditSrc.includes('admin.commercial.cost-matrix'));

    const seqSrc = fs.readFileSync(path.resolve('src/app/api/commercial/billing/sequence-override/route.ts'), 'utf8');
    assert.ok(seqSrc.includes('admin.commercial.billing.config.view'));
    assert.ok(seqSrc.includes('admin.commercial.billing.config.edit'));
    assert.ok(seqSrc.includes('hasBillingApiPermission'));
});

test('GC-720.3: Navegación efectiva independiente Facturación vs Cartera y guards sin useSearchParams', () => {
    const onlyBilling = resolveEffectiveNavItems(
        { role: 'FACTURADOR', custom_permissions: [BILLING_VIEW_KEYS[0]] },
        []
    ).map((i) => i.id);
    assert.ok(onlyBilling.includes('admin.commercial.billing'));
    assert.equal(onlyBilling.includes('admin.commercial.portfolio'), false);

    const onlyPortfolio = resolveEffectiveNavItems(
        { role: 'CARTERA', custom_permissions: [PORTFOLIO_VIEW_KEYS[0]] },
        []
    ).map((i) => i.id);
    assert.ok(onlyPortfolio.includes('admin.commercial.portfolio'));
    assert.equal(onlyPortfolio.includes('admin.commercial.billing'), false);

    const legacyBilling = resolveEffectiveNavItems(
        { role: 'MIXTO', custom_permissions: ['billing'] },
        []
    ).map((i) => i.id);
    assert.ok(legacyBilling.includes('admin.commercial.billing'));
    assert.ok(legacyBilling.includes('admin.commercial.portfolio'));

    const onlyCommercial = resolveEffectiveNavItems(
        { role: 'COMERCIAL', custom_permissions: ['admin.commercial'] },
        []
    ).map((i) => i.id);
    assert.equal(onlyCommercial.includes('admin.commercial.billing'), false);
    assert.equal(onlyCommercial.includes('admin.commercial.portfolio'), false);

    const layoutSrc = fs.readFileSync(path.resolve('src/app/admin/layout.tsx'), 'utf8');
    assert.equal(layoutSrc.includes('useSearchParams'), false, 'admin/layout.tsx no debe usar useSearchParams');
    assert.ok(layoutSrc.includes('/admin/commercial/portfolio'));
});

test('GC-720.4 & GC-720.5 & GC-720.6: Desacople UI completo, Solo Consulta y Migración SQL 720 preservando 709', () => {
    const portfolioPage = fs.readFileSync(path.resolve('src/app/admin/commercial/portfolio/page.tsx'), 'utf8');
    assert.ok(portfolioPage.startsWith("'use client';"), 'portfolio/page.tsx debe iniciar con use client en línea 1');
    assert.ok(portfolioPage.includes('PortfolioInvoicesView'));
    assert.ok(portfolioPage.includes('PortfolioDossiersSubmodule'));
    assert.ok(portfolioPage.includes('PortfolioCreditPolicyTab'));

    const billingPage = fs.readFileSync(path.resolve('src/app/admin/commercial/billing/page.tsx'), 'utf8');
    assert.equal(billingPage.includes('PortfolioSubmodule'), false);
    assert.equal(billingPage.includes('creditGuardMode'), false);
    assert.equal(billingPage.includes('dossiersDataMap'), false);

    const printCredit = fs.readFileSync(path.resolve('src/app/admin/commercial/billing/print-credit/[id]/page.tsx'), 'utf8');
    assert.ok(printCredit.includes('/admin/commercial/portfolio?tab=dossiers'));
    assert.equal(printCredit.includes('href="/admin/commercial/billing"'), false);

    const overweightModal = fs.readFileSync(path.resolve('src/components/admin/billing/OverweightBillingArbitrationModal.tsx'), 'utf8');
    assert.ok(overweightModal.includes('if (canEdit && autoAbsorbCandidates.length > 0)'));

    const sqlPath = path.resolve('supabase/migrations/20270102090000_escenario_720_billing_portfolio_granular_rbac.sql');
    assert.ok(fs.existsSync(sqlPath));
    const sql = fs.readFileSync(sqlPath, 'utf8');
    assert.ok(sql.includes("key = 'system_roles'"), 'Debe preservar Escenario 709 (system_roles)');
    assert.ok(sql.includes('admin.commercial.billing.portfolio.credit_policy.edit'));
    assert.ok(sql.includes('admin.commercial.billing.invoicing.operations.edit'));
    assert.ok(sql.includes("clean_p = 'admin.commercial'"), 'SQL has_billing_permission debe aislar literal admin.commercial');
});
