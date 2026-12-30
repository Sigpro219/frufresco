import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveGcpOptimizerCredentials } from '../../src/lib/transport/gcpCredentials';

const SAMPLE_SA = {
  client_email: 'optimizer@frufresco-prod.iam.gserviceaccount.com',
  private_key: '-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqh\\n-----END PRIVATE KEY-----\\n',
  project_id: 'frufresco-prod',
};

test('GC-1: decodifica Base64 envuelto en comillas y con saltos de línea', () => {
  const b64 = Buffer.from(JSON.stringify(SAMPLE_SA), 'utf8').toString('base64');
  const wrapped = `"${b64.slice(0, 24)}\r\n${b64.slice(24)}"`;

  const res = resolveGcpOptimizerCredentials({
    rawServiceAccountKey: wrapped,
    rawProjectId: ' "custom-proj" ',
  });

  assert.equal(res.status, 'service_account');
  assert.equal(res.projectId, 'custom-proj');
  assert.equal(res.serviceAccount?.client_email, SAMPLE_SA.client_email);
  assert.ok(res.serviceAccount?.private_key.includes('\nMIIEvQIBADANBgkqh\n'));
  assert.equal(res.reason, null);
});

test('GC-2: JSON crudo con \\n escapado normaliza private_key y conserva project_id', () => {
  const res = resolveGcpOptimizerCredentials({
    rawServiceAccountKey: `'${JSON.stringify(SAMPLE_SA)}'`,
  });

  assert.equal(res.status, 'service_account');
  assert.equal(res.projectId, 'frufresco-prod');
  assert.equal(res.serviceAccount?.private_key.includes('\\n'), false);
  assert.equal(res.reason, null);
});

test('GC-3a: variables ausentes retornan status missing', () => {
  const res = resolveGcpOptimizerCredentials({});
  assert.equal(res.status, 'missing');
  assert.equal(res.serviceAccount, null);
  assert.equal(res.reason, 'no_gcp_credentials_configured');
});

test('GC-3b: JSON/Base64 corrupto o sin campos requeridos retorna invalid sin fugar secretos', () => {
  const secretGarbage = 'SECRET_VALUE_SHOULD_NOT_LEAK_12345';
  const resCorrupt = resolveGcpOptimizerCredentials({
    rawServiceAccountKey: secretGarbage,
  });

  assert.equal(resCorrupt.status, 'invalid');
  assert.equal(resCorrupt.serviceAccount, null);
  assert.equal(resCorrupt.reason, 'invalid_json_or_missing_fields');
  assert.equal(resCorrupt.reason?.includes(secretGarbage), false);

  const missingFields = Buffer.from(JSON.stringify({ project_id: 'only-id' }), 'utf8').toString('base64');
  const resMissingFields = resolveGcpOptimizerCredentials({
    rawServiceAccountKey: missingFields,
  });

  assert.equal(resMissingFields.status, 'invalid');
  assert.equal(resMissingFields.reason, 'invalid_json_or_missing_fields');
});

test('Fallback a api_key con comillas cuando falta SA o cuando SA es inválida', () => {
  const resDirect = resolveGcpOptimizerCredentials({
    rawProjectId: "'proj-1'",
    rawOptimizationKey: '"AIzaSyTestKey"',
  });
  assert.equal(resDirect.status, 'api_key');
  assert.equal(resDirect.projectId, 'proj-1');
  assert.equal(resDirect.apiKey, 'AIzaSyTestKey');
  assert.equal(resDirect.reason, null);

  const resFallback = resolveGcpOptimizerCredentials({
    rawServiceAccountKey: 'not-valid-base64',
    rawProjectId: 'proj-1',
    rawOptimizationKey: 'AIzaSyTestKey',
  });
  assert.equal(resFallback.status, 'api_key');
  assert.equal(resFallback.reason, 'service_account_invalid_fallback_api_key');
});

test('Fallback a fileServiceAccountJson cuando rawServiceAccountKey está vacío', () => {
  const res = resolveGcpOptimizerCredentials({
    rawServiceAccountKey: '   ',
    fileServiceAccountJson: JSON.stringify(SAMPLE_SA),
  });
  assert.equal(res.status, 'service_account');
  assert.equal(res.projectId, 'frufresco-prod');
  assert.equal(res.serviceAccount?.client_email, SAMPLE_SA.client_email);
});
