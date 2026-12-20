// The shared request handling answers every operation of the pinned specification with a declared response:
// 401 without the API key, 400 for an invalid tenant or malformed JSON, and 413 for a body over 1 MiB.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import YAML from 'yaml';

const require = createRequire(import.meta.url);
const specRoot = process.env.OUSIF_SPEC_DIR
  ? path.resolve(process.env.OUSIF_SPEC_DIR)
  : path.dirname(require.resolve('@ousif/protocol-spec/package.json'));
const openapi = YAML.parse(fs.readFileSync(path.join(specRoot, 'openapi.yaml'), 'utf8'), { uniqueKeys: true });

const KEY = 'pipeline-test-key';
process.env.PORT = '0';
process.env.OUSIF_DB = ':memory:';
process.env.OUSIF_RATE_LIMIT = '100000';
process.env.OUSIF_API_KEY = KEY;
const { server, service } = await import('../src/server.js');
if (!server.listening) await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;

const operations = [];
for (const [route, item] of Object.entries(openapi.paths)) {
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    if (item[method]) operations.push({ route, method: method.toUpperCase(), op: item[method] });
  }
}
const fill = (route, tenant) => route.replace('{tenant}', tenant).replace(/\{([^}]+)\}/g, (_, name) => `pipeline-${name}`);

async function send(method, pathname, { key, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers['X-API-Key'] = key;
  const response = await fetch(base + pathname, { method, headers, body });
  const json = await response.json();
  return { status: response.status, code: json?.error?.code };
}

test('every specified operation answers the shared request checks with declared responses', async (t) => {
  t.after(async () => {
    service.close();
    await new Promise((resolve) => server.close(resolve));
    service.store.close();
  });
  const problems = [];
  let probes = 0;
  const check = (op, probe, res, status, code) => {
    probes += 1;
    if (res.status !== status || res.code !== code) problems.push(`${op.operationId} ${probe}: expected ${status} ${code}, got ${res.status} ${res.code}`);
    if (!op.responses?.[String(res.status)]) problems.push(`${op.operationId} ${probe}: HTTP ${res.status} is not declared`);
  };
  for (const { route, method, op } of operations) {
    const open = Array.isArray(op.security) && op.security.length === 0;
    const body = ['POST', 'DELETE'].includes(method) ? '{}' : undefined;
    if (!open) check(op, 'without the API key', await send(method, fill(route, 'demo'), { body }), 401, 'UNAUTHORIZED');
    if (route.includes('{tenant}')) check(op, 'with an invalid tenant', await send(method, fill(route, 'Invalid_Tenant'), { key: KEY, body }), 400, 'INVALID_TENANT');
    if (op.requestBody) {
      check(op, 'with malformed JSON', await send(method, fill(route, 'demo'), { key: KEY, body: '{"pipeline":' }), 400, 'INVALID_JSON');
      check(op, 'with a body over 1 MiB', await send(method, fill(route, 'demo'), { key: KEY, body: `"${'x'.repeat(1_048_576)}"` }), 413, 'BODY_TOO_LARGE');
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(probes > 0);
});
