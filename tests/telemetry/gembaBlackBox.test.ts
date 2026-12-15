import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTelemetryFingerprint,
  extractTelemetryErrorDetails,
  generateShortTraceCode,
  sanitizeTelemetryPayload,
} from '../../src/lib/telemetry/telemetryUtils';
import { reportErrorToBlackBox } from '../../src/lib/telemetry/gembaBlackBox';
import { buildSentryEnvelope, parseSentryDsn } from '../../src/lib/telemetry/serverBlackBox';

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

  it('parseSentryDsn parsea DSN válido, con path prefix, y rechaza vacío o malformado', () => {
    const valid = parseSentryDsn('https://abc123key@o450000.ingest.us.sentry.io/450001');
    assert.ok(valid);
    assert.equal(valid.publicKey, 'abc123key');
    assert.equal(valid.projectId, '450001');
    assert.equal(
      valid.envelopeUrl,
      'https://o450000.ingest.us.sentry.io/api/450001/envelope/?sentry_key=abc123key&sentry_version=7'
    );

    const withPrefix = parseSentryDsn('https://pub99@sentry.ejemplo.co/subpath/77');
    assert.ok(withPrefix);
    assert.equal(
      withPrefix.envelopeUrl,
      'https://sentry.ejemplo.co/subpath/api/77/envelope/?sentry_key=pub99&sentry_version=7'
    );

    assert.equal(parseSentryDsn(''), null);
    assert.equal(parseSentryDsn(null), null);
    assert.equal(parseSentryDsn('not-a-url'), null);
    assert.equal(parseSentryDsn('https://no-key.sentry.io/123'), null);
    assert.equal(parseSentryDsn('https://key@sentry.io/'), null);
  });

  it('buildSentryEnvelope construye envelope NDJSON de 3 líneas con traceCode, fingerprint y tags', () => {
    const dsnInfo = parseSentryDsn('https://abc123key@o450000.ingest.us.sentry.io/450001');
    assert.ok(dsnInfo);

    const raw = buildSentryEnvelope(dsnInfo, {
      traceCode: 'GF-7K9M',
      fingerprint: 'api|/api/orders/public|db_timeout',
      severity: 'fatal',
      source: 'api',
      module: 'orders/public',
      route: '/api/orders/public',
      message: 'Connection timeout',
      stack: 'Error: Connection timeout\n  at POST',
      userId: 'user-1',
      userRole: 'b2b_client',
      metadata: { orderId: 'ord-9' },
    });

    const lines = raw.split('\n');
    assert.equal(lines.length, 3);

    const envHeader = JSON.parse(lines[0]) as Record<string, unknown>;
    const itemHeader = JSON.parse(lines[1]) as Record<string, unknown>;
    const eventPayload = JSON.parse(lines[2]) as Record<string, unknown>;

    assert.equal(envHeader.dsn, dsnInfo.dsn);
    assert.equal(typeof envHeader.event_id, 'string');
    assert.equal(itemHeader.type, 'event');
    assert.equal(eventPayload.level, 'fatal');
    assert.equal(eventPayload.logger, 'frufresco.blackbox');
    assert.equal(eventPayload.message, '[GF-7K9M] Connection timeout');
    assert.deepEqual(eventPayload.fingerprint, ['api|/api/orders/public|db_timeout']);
    assert.deepEqual(eventPayload.tags, {
      traceCode: 'GF-7K9M',
      source: 'api',
      module: 'orders/public',
      route: '/api/orders/public',
      userRole: 'b2b_client',
    });
  });
});
