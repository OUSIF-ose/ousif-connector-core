import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAdapter, manifest } from '../src/index.js';
const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));

test('OSD maps to OUSIF telemetry without claiming a live device', () => {
  const adapter = createAdapter();
  const result = adapter.parseMessage(fixture('m30-osd.json'));
  assert.equal(result.kind, 'telemetry');
  assert.equal(result.position.latitude, 22.5431);
  assert.equal(result.battery_percent, 92);
  assert.equal(result.simulation, true);
  assert.equal(manifest.live, false);
});

test('DJI result=0 is only service acceptance, never physical completion', () => {
  const result = createAdapter().parseMessage(fixture('services-reply.json'));
  assert.equal(result.kind, 'command_acceptance');
  assert.equal(result.accepted, true);
  assert.match(result.notice, /不等于物理执行终态/);
});

test('unregistered topics remain unsupported', () => {
  const result = createAdapter().parseMessage({ topic: 'thing/product/x/unknown', message: { data: {} } });
  assert.equal(result.kind, 'unsupported');
});

test('wayline output is explicitly a non-live mapping preview', async () => {
  const adapter = createAdapter();
  const preview = adapter.encapsulateMessage({ name: 'patrol.start', message_id: 'm1', transaction_id: 't1', payload: {} });
  assert.equal(preview.method, 'flighttask_prepare');
  assert.equal(preview.live_valid, false);
  assert.ok(preview.validation_errors.length > 0);
  const accepted = await adapter.dispatch({ name: 'status.query', transaction_id: 't2', payload: {} });
  assert.equal(accepted.simulation, true);
});
