import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAdapter, manifest } from '../src/meituan-delivery.js';
const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/handoff.json', import.meta.url), 'utf8'));

test('handoff fixture maps to the OUSIF S2-02 workflow', () => {
  const result = createAdapter().parseMessage(fixture);
  assert.equal(result.cluster, 'S2-02');
  assert.equal(result.handoff.phase, 'PREPARE');
  assert.equal(result.simulation, true);
  assert.match(result.boundary, /不是美团私有 API/);
});

test('missing order or segment is rejected as invalid', () => {
  const result = createAdapter().parseMessage({ message: { state: 'IN_TRANSIT' } });
  assert.equal(result.kind, 'invalid');
});

test('adapter never invents a Meituan vendor message', async () => {
  const result = await createAdapter().dispatch({ name: 'delivery.start', transaction_id: 'demo-tx', payload: { order_ref: 'DEMO' } });
  assert.equal(result.vendor_message.vendor_message, null);
  assert.equal(result.vendor_message.live_valid, false);
  assert.equal(manifest.live, false);
});
