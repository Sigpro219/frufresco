import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidRedBoxTransition,
  resolveTransitionOutcome,
} from '../../src/lib/ops/redBoxEngine';

test('GC-619-3: transición voided es válida desde etapa abierta hacia cerrado y resuelve status voided', () => {
  assert.equal(
    isValidRedBoxTransition({
      currentStage: 'recepcion',
      toStage: 'cerrado',
      action: 'voided',
    }),
    true
  );

  assert.equal(
    isValidRedBoxTransition({
      currentStage: 'cerrado',
      toStage: 'cerrado',
      action: 'voided',
    }),
    false
  );

  const outcome = resolveTransitionOutcome('voided', 'cerrado');
  assert.equal(outcome.status, 'voided');
  assert.equal(outcome.currentStage, 'cerrado');
  assert.equal(outcome.isClosed, true);
});
