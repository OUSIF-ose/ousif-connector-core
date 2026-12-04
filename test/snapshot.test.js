import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';

test('JSON snapshot mode preserves devices, leases and audit across restarts', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-snapshot-'));
  let store;
  t.after(() => {
    if (store) store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const file = path.join(directory, 'ousif.db');
  store = new Store(file, { snapshot: true });
  assert.equal(store.storageMode, 'json-snapshot');
  const lease = store.saveLease({ tenant_id: 'demo', device_id: 'sim-ugv-01', lease_id: 'lease-snapshot', owner: 'snapshot-test', generation: 7, expires_at: new Date(Date.now() + 60_000).toISOString(), scopes: ['inspection.start'] });
  store.audit('demo', 'SNAPSHOT_TEST', 'sim-ugv-01', null, { lease: lease.lease_id });
  store.close();
  assert.ok(fs.existsSync(`${file}.snapshot.json`));
  store = new Store(file, { snapshot: true });
  assert.equal(store.getLatestLease('demo', 'sim-ugv-01').generation, 7);
  assert.ok(store.listAudit('demo').some((item) => item.event_type === 'SNAPSHOT_TEST'));
});

test('invalid JSON snapshot fails explicitly instead of silently losing data', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-snapshot-invalid-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ousif.db');
  fs.writeFileSync(`${file}.snapshot.json`, '{"version":999,"tables":{}}');
  assert.throws(() => new Store(file, { snapshot: true }), /Invalid OUSIF JSON snapshot/);
});
