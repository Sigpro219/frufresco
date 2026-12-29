import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveAgreementLifecycle,
    mapLifecycleToneToLetterheadBadge,
    parseAgreementSnapshotName,
    filterAndNormalizeAgreementItems,
    matchesAgreementOmnibox,
} from '@/lib/b2b/b2bAgreementUtils';
import {
    classifyCrateMovement,
    formatCrateOrderReference,
    matchesCrateOmnibox,
} from '@/lib/b2b/b2bCratesUtils';

describe('Escenario 692 — b2bAgreementUtils', () => {
    it('resuelve ciclo de vida en America/Bogota (vigente, por vencer, gracia 30d, vencido, futuro y continuo)', () => {
        const today = '2026-12-28';

        const active = resolveAgreementLifecycle({ start_date: '2026-12-10', valid_until: '2027-12-10' }, today);
        assert.equal(active.lifecycle, 'active');
        assert.equal(active.isActive, true);
        assert.equal(active.isExpiringSoon, false);
        assert.equal(active.tone, 'emerald');
        assert.equal(mapLifecycleToneToLetterheadBadge(active.tone), 'emerald');

        const soon = resolveAgreementLifecycle({ start_date: '2026-01-01', valid_until: '2027-01-05' }, today);
        assert.equal(soon.lifecycle, 'active');
        assert.equal(soon.isActive, true);
        assert.equal(soon.isExpiringSoon, true);
        assert.equal(soon.daysRemaining, 8);
        assert.equal(soon.tone, 'amber');

        const grace = resolveAgreementLifecycle({ start_date: '2026-01-01', valid_until: '2026-12-20' }, today);
        assert.equal(grace.lifecycle, 'grace_30d');
        assert.equal(grace.isActive, false);
        assert.equal(grace.daysExpired, 8);
        assert.equal(grace.tone, 'amber');

        const expired = resolveAgreementLifecycle({ start_date: '2025-01-01', valid_until: '2026-11-01' }, today);
        assert.equal(expired.lifecycle, 'expired_over_30d');
        assert.equal(expired.isActive, false);
        assert.equal(expired.tone, 'red');
        assert.equal(mapLifecycleToneToLetterheadBadge(expired.tone), 'dark');

        const future = resolveAgreementLifecycle({ start_date: '2027-01-15', valid_until: '2027-12-15' }, today);
        assert.equal(future.lifecycle, 'future');
        assert.equal(future.isActive, false);
        assert.equal(future.tone, 'slate');
        assert.equal(mapLifecycleToneToLetterheadBadge(future.tone), 'light');

        const continuous = resolveAgreementLifecycle({ start_date: '2026-01-01', valid_until: null }, today);
        assert.equal(continuous.lifecycle, 'active');
        assert.equal(continuous.daysRemaining, null);
    });

    it('limpia [DTO_COMERCIAL: X%] y resuelve descuento efectivo', () => {
        const parsed = parseAgreementSnapshotName('CONVENIO CESAP [DTO_COMERCIAL: 7.5%] - 2026', 5);
        assert.equal(parsed.cleanName, 'CONVENIO CESAP - 2026');
        assert.equal(parsed.commercialDiscountPct, 7.5);

        const fallback = parseAgreementSnapshotName('CONVENIO NORMAL', 4);
        assert.equal(fallback.cleanName, 'CONVENIO NORMAL');
        assert.equal(fallback.commercialDiscountPct, 4);
    });

    it('filtra productos inactivos, mapea categorías completas y soporta Omnibox fonético + #ID exacto', () => {
        const normalized = filterAndNormalizeAgreementItems([
            {
                id: '1',
                product_id: 'p1',
                unit_price: 12900,
                products: { id: 'p1', accounting_id: 740, name: 'Arveja Desgranada', unit_of_measure: 'Kg', category: 'HO', is_active: true, iva_rate: 0 },
            },
            {
                id: '2',
                product_id: 'p2',
                unit_price: 32000,
                products: { id: 'p2', accounting_id: 1658, name: 'Hongo Champiñon', unit_of_measure: 'Kg', category: 'VE', is_active: false },
            },
            {
                id: '3',
                product_id: 'p3',
                unit_price: 4900,
                products: { id: 'p3', accounting_id: 47, name: 'Plátano Hartón', unit_of_measure: 'Kg', category: 'FR', is_active: true, iva_rate: 5 },
            },
        ]);

        assert.equal(normalized.length, 2);
        assert.equal(normalized[0].categoryLabel, 'Hortalizas');
        assert.equal(normalized[1].iva_rate, 5);

        assert.equal(matchesAgreementOmnibox(normalized[1], 'platano'), true);
        assert.equal(matchesAgreementOmnibox(normalized[0], '#740'), true);
        assert.equal(matchesAgreementOmnibox(normalized[0], '#74'), false);
        assert.equal(matchesAgreementOmnibox(normalized[0], 'arveja, platano'), true);
    });
});

describe('Escenario 693 — b2bCratesUtils', () => {
    it('clasifica correctamente canje, daño, devolución bodega, retorno patio, entrega y recogida', () => {
        assert.equal(
            classifyCrateMovement({ id: '1', created_at: '2026-12-28T15:00:00Z', delivered_qty: 10, received_qty: 8 }).kind,
            'exchange'
        );
        assert.equal(
            classifyCrateMovement({ id: '2', created_at: '2026-12-28T15:00:00Z', movement_type: 'crate_damage', type: 'damage' }).kind,
            'damage'
        );
        assert.equal(
            classifyCrateMovement({ id: '3', created_at: '2026-12-28T15:00:00Z', movement_type: 'warehouse_return', received_qty: 5 }).bucket,
            'pickup'
        );
        assert.equal(
            classifyCrateMovement({ id: '4', created_at: '2026-12-28T15:00:00Z', movement_type: 'yard_direct_return', received_qty: 12 }).kind,
            'yard_return'
        );
    });

    it('formatea referencia oficial DDMM_XXXX en America/Bogota sin perder notas ni soporte Omnibox', () => {
        const mov = {
            id: 'mov-1',
            order_id: 'ord-1',
            created_at: '2026-12-29T02:00:00Z', // 2026-12-28 21:00 COT
            branch_name: 'CESAP SEDE NORTE',
            orders: {
                id: 'ord-1',
                sequence_id: 3792,
                created_at: '2026-12-29T02:00:00Z',
            },
        };
        const ref = formatCrateOrderReference(mov);
        assert.equal(ref.label, 'Remisión 2812_3792');
        assert.equal(ref.orderId, 'ord-1');
        assert.equal(matchesCrateOmnibox(mov, '2812_3792'), true);
        assert.equal(matchesCrateOmnibox(mov, 'sede norte'), true);
        // Fuzzy fonético (z↔s, ce↔se, ci↔si)
        assert.equal(matchesCrateOmnibox(mov, 'remicion'), true);
        assert.equal(matchesCrateOmnibox(mov, 'zede'), true);
        assert.equal(matchesCrateOmnibox(mov, 'sesap, remicion'), true);
    });
});
