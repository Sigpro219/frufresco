import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildNicknamesMap,
    lookupNicknameException,
    resolveEffectiveSelectedOptions,
} from '../../src/lib/procurement/nicknameOptions';
import { getCanonicalProcurementSpec } from '../../src/lib/procurement/procurementNettingEngine';

describe('H9: Paridad Canónica de preferred_options (nicknameOptions)', () => {
    it('GC-H9-1: Peñalisa #237 con selected_options={} hereda Maduración: Pintón', () => {
        const map = buildNicknamesMap([
            {
                customer_id: 'penalisa-id',
                product_id: 'fresa-237',
                preferred_options: { Maduración: 'Pintón' },
                picking_note: null,
            },
        ]);
        const exc = lookupNicknameException(map, 'penalisa-id', 'colsub-parent', 'fresa-237');
        const effective = resolveEffectiveSelectedOptions({}, exc);
        assert.equal(effective['Maduración'], 'Pintón');
        assert.equal(
            getCanonicalProcurementSpec({
                selected_options: effective,
                product_name: 'Fresa mediana',
                purchase_unit: 'Kg',
            }),
            'Pintón'
        );
    });

    it('GC-H9-2: Ítem con Maduración: Maduro explícito preserva Maduro y produce especificación ""', () => {
        const exc = { preferred_options: { Maduración: 'Pintón' } };
        const effective = resolveEffectiveSelectedOptions({ Maduración: 'Maduro' }, exc);
        assert.equal(effective['Maduración'], 'Maduro');
        assert.equal(
            getCanonicalProcurementSpec({
                selected_options: effective,
                product_name: 'Fresa mediana',
                purchase_unit: 'Kg',
            }),
            ''
        );
    });

    it('GC-H9-3: Lápida _preferred_applied=true respeta opt-out y no re-inyecta Pintón', () => {
        const exc = { preferred_options: { Maduración: 'Pintón' } };
        const effective = resolveEffectiveSelectedOptions({ _preferred_applied: true }, exc);
        assert.equal(effective['Maduración'], undefined);
        assert.equal(
            getCanonicalProcurementSpec({
                selected_options: effective,
                product_name: 'Fresa mediana',
                purchase_unit: 'Kg',
            }),
            ''
        );
    });

    it('GC-H9-4: Sucursal con fila propia sin Maduración ({}) no hereda Pintón de matriz (fallback por fila)', () => {
        const map = buildNicknamesMap([
            {
                customer_id: 'sucursal-id',
                product_id: 'fresa-237',
                preferred_options: {},
                picking_note: null,
            },
            {
                customer_id: 'matriz-id',
                product_id: 'fresa-237',
                preferred_options: { Maduración: 'Pintón' },
                picking_note: null,
            },
        ]);
        const exc = lookupNicknameException(map, 'sucursal-id', 'matriz-id', 'fresa-237');
        const effective = resolveEffectiveSelectedOptions({}, exc);
        assert.equal(effective['Maduración'], undefined);
        assert.equal(
            getCanonicalProcurementSpec({
                selected_options: effective,
                product_name: 'Fresa mediana',
                purchase_unit: 'Kg',
            }),
            ''
        );
    });
});
