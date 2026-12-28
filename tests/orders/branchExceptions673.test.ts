import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveEffectiveClientExceptions,
    sanitizePreferredOptionsForSave,
    type NicknameExceptionRecord,
} from '@/lib/procurement/nicknameOptions';

describe('Escenario 673 — Aislamiento Sucursal -> Casa Matriz (product_nicknames) y Sanitización', () => {
    const COLSUB_MATRIZ = '54b72961-2362-49d9-906b-df78ef944d7e';
    const COLSUB_CATERING = 'ed010ed8-8e59-4028-9e5d-692764fe42c7';
    const COLSUB_PENALISA = 'd1eb09b9-0790-4f6c-a1cd-8a20983ec5b1';
    const COLSUB_EL_CUBO = '76e470ca-96c0-4969-a884-ebee4738d716';
    const FRESA_JUMBO_ID = 'cfe86f92-a75c-4200-820c-859d43cbdf25';
    const TOMATE_CHONTO_ID = 'prod-tomate-chonto';
    const BANANO_ID = 'prod-banano';

    it('GC-1: Colsubsidio Catering nunca hereda Fresa Jumbo Pintón de sucursales hermanas (Peñalisa / El Cubo)', () => {
        const rows: NicknameExceptionRecord[] = [
            {
                customer_id: COLSUB_PENALISA,
                product_id: FRESA_JUMBO_ID,
                preferred_options: { Maduración: 'Pintón' },
            },
            {
                customer_id: COLSUB_EL_CUBO,
                product_id: FRESA_JUMBO_ID,
                preferred_options: { Maduración: 'Pintón' },
            },
            {
                customer_id: COLSUB_CATERING,
                product_id: TOMATE_CHONTO_ID,
                preferred_options: { Maduración: 'Pintón', Tamaño: 'Grande' },
            },
        ];

        const resolved = resolveEffectiveClientExceptions(rows, COLSUB_CATERING, COLSUB_MATRIZ);
        assert.equal(resolved.length, 1);
        assert.equal(resolved[0].product_id, TOMATE_CHONTO_ID);
        assert.equal(resolved.find(r => r.product_id === FRESA_JUMBO_ID), undefined);
    });

    it('GC-2: Precedencia estricta profileId > parentId, incluyendo override explícito con preferred_options: {}', () => {
        const rows: NicknameExceptionRecord[] = [
            {
                customer_id: COLSUB_MATRIZ,
                product_id: FRESA_JUMBO_ID,
                preferred_options: { Maduración: 'Pintón' },
                picking_note: 'Canastilla verde',
            },
            {
                customer_id: COLSUB_CATERING,
                product_id: FRESA_JUMBO_ID,
                preferred_options: {},
                picking_note: 'Canastilla verde',
            },
            {
                customer_id: COLSUB_MATRIZ,
                product_id: BANANO_ID,
                preferred_options: { Maduración: 'Pintón' },
            },
            {
                customer_id: COLSUB_PENALISA,
                product_id: BANANO_ID,
                preferred_options: { Maduración: 'Verde' },
            },
        ];

        const resolved = resolveEffectiveClientExceptions(rows, COLSUB_CATERING, COLSUB_MATRIZ);
        assert.equal(resolved.length, 2);

        const fresa = resolved.find(r => r.product_id === FRESA_JUMBO_ID);
        assert.equal(fresa?.customer_id, COLSUB_CATERING);
        assert.deepEqual(fresa?.preferred_options, {});

        const banano = resolved.find(r => r.product_id === BANANO_ID);
        assert.equal(banano?.customer_id, COLSUB_MATRIZ);
        assert.deepEqual(banano?.preferred_options, { Maduración: 'Pintón' });
    });

    it('maneja bordes: null, undefined, arreglo vacío, profileId vacío y parentId === profileId', () => {
        assert.deepEqual(resolveEffectiveClientExceptions(null, COLSUB_CATERING, COLSUB_MATRIZ), []);
        assert.deepEqual(resolveEffectiveClientExceptions(undefined, COLSUB_CATERING, COLSUB_MATRIZ), []);
        assert.deepEqual(resolveEffectiveClientExceptions([], COLSUB_CATERING, COLSUB_MATRIZ), []);
        assert.deepEqual(
            resolveEffectiveClientExceptions(
                [{ customer_id: COLSUB_CATERING, product_id: FRESA_JUMBO_ID }],
                '',
                COLSUB_MATRIZ
            ),
            []
        );
        const sameParent = resolveEffectiveClientExceptions(
            [{ customer_id: COLSUB_CATERING, product_id: FRESA_JUMBO_ID, preferred_options: { Maduración: 'Pintón' } }],
            COLSUB_CATERING,
            COLSUB_CATERING
        );
        assert.equal(sameParent.length, 1);
        assert.equal(sameParent[0].customer_id, COLSUB_CATERING);
    });

    it('GC-3: sanitizePreferredOptionsForSave limpia metadatos, notas, Maduro|..., Estándar y Kg trivial', () => {
        const fresaConfig = [
            { name: 'Maduración' },
            { name: 'Presentación' },
            { name: 'Gramaje frutas' },
        ];

        const dirty = {
            _preferred_applied: true,
            _original_qty: 5,
            nota_alistamiento: 'En canastilla',
            'Nota de alistamiento': 'Otra nota',
            picking_note: 'No guardar',
            Inexistente: 'Valor',
            Maduración: 'Maduro|0',
            Presentación: 'Kg',
            Gramaje: 'Estándar',
        };

        assert.deepEqual(sanitizePreferredOptionsForSave(dirty, fresaConfig, 'Kg'), {});

        const mixed = {
            _preferred_applied: true,
            Maduración: 'Pintón',
            Presentación: 'Unidad 50 gr|50',
            Gramaje: '180-200 gr',
        };
        assert.deepEqual(sanitizePreferredOptionsForSave(mixed, fresaConfig, 'Kg'), {
            Maduración: 'Pintón',
            Presentación: 'Unidad 50 gr|50',
            'Gramaje frutas': '180-200 gr',
        });

        assert.deepEqual(
            sanitizePreferredOptionsForSave({ Maduración: 'Madura' }, [{ name: 'Maduración' }], 'Kg'),
            {}
        );
        assert.deepEqual(
            sanitizePreferredOptionsForSave({ Punto: 'Maduro' }, [{ name: 'Punto' }], 'Kg'),
            {}
        );
        assert.deepEqual(
            sanitizePreferredOptionsForSave({ Gramaje: '150 gr' }, [{ name: 'Gramaje' }], 'Kg'),
            { Gramaje: '150 gr' }
        );
        assert.deepEqual(sanitizePreferredOptionsForSave({ Maduración: 'Pintón' }, null, 'Kg'), {});
        assert.deepEqual(sanitizePreferredOptionsForSave({ Maduración: 'Pintón' }, [], 'Kg'), {});
    });
});
