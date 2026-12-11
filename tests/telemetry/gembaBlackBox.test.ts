import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTelemetryFingerprint,
  extractTelemetryErrorDetails,
  generateShortTraceCode,
  sanitizeTelemetryPayload,
} from '../../src/lib/telemetry/telemetryUtils';
import { reportErrorToBlackBox } from '../../src/lib/telemetry/gembaBlackBox';

describe('Caja Negra Forense (Escenario 599)', () => {
  it('enmascara recursivamente secretos y trunca cadenas mayores a 400 caracteres', () => {
    const input = {
      password: 'mi-password-123',
      token: 'jwt-abc',
      nested: {
        apiKey: 'AIzaSy-secret',
        authorization: 'Bearer xxx',
        cookie: 'sb=123',
        note: 'ok-operacion',
      },
      longPayload: 'x'.repeat(450),
      items: [1, 2, { secretValue: 'hidden', ok: true }],
    };

    const clean = sanitizeTelemetryPayload(input) as Record<string, any>;
    assert.equal(clean.password, '[REDACTED_SECRET]');
    assert.equal(clean.token, '[REDACTED_SECRET]');
    assert.equal(clean.nested.apiKey, '[REDACTED_SECRET]');
    assert.equal(clean.nested.authorization, '[REDACTED_SECRET]');
    assert.equal(clean.nested.cookie, '[REDACTED_SECRET]');
    assert.equal(clean.nested.note, 'ok-operacion');
    assert.match(clean.longPayload, /\.\.\.\[TRUNCATED_450_CHARS\]$/);
    assert.equal(clean.items[2].secretValue, '[REDACTED_SECRET]');
    assert.equal(clean.items[2].ok, true);
  });

  it('genera códigos cortos GF-XXXX sin caracteres ambiguos (0/O/1/I)', () => {
    for (let i = 0; i < 20; i++) {
      const code = generateShortTraceCode();
      assert.match(code, /^GF-[2-9A-HJ-NP-Z]{4}$/);
    }
  });

  it('extrae detalles de errores Error/objeto/string y construye fingerprint determinista', () => {
    const errDetails = extractTelemetryErrorDetails(new Error('Fallo de red en báscula'));
    assert.equal(errDetails.message, 'Fallo de red en báscula');
    assert.ok(errDetails.stack);

    const objDetails = extractTelemetryErrorDetails({ error_description: 'Token inválido' });
    assert.equal(objDetails.message, 'Token inválido');

    const fp1 = buildTelemetryFingerprint('ops', '/api/ops/recogida/assign', errDetails.message);
    const fp2 = buildTelemetryFingerprint('ops', '/api/ops/recogida/assign', errDetails.message);
    assert.equal(fp1, fp2);
  });

  it('reportErrorToBlackBox devuelve traceCode válido, deduplica y nunca lanza excepción', () => {
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      const uniqueMsg = `Test blackbox fault ${Date.now()}`;
      const code1 = reportErrorToBlackBox({
        source: 'client',
        severity: 'warning',
        module: 'unit-test-blackbox',
        route: '/ops/recogida',
        error: new Error(uniqueMsg),
        metadata: { token: 'secret-token', safe: 'ok' },
      });
      const code2 = reportErrorToBlackBox({
        source: 'client',
        severity: 'warning',
        module: 'unit-test-blackbox',
        route: '/ops/recogida',
        error: new Error(uniqueMsg),
      });

      assert.match(code1, /^GF-[2-9A-HJ-NP-Z]{4}$/);
      assert.equal(code2, code1);
    } finally {
      console.error = originalConsoleError;
    }
  });
});
