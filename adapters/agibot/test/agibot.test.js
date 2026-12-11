import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAdapter, manifest } from '../src/agibot-aimrt.js';
const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/task-state.json', import.meta.url), 'utf8'));

test('task-state fixture stays at the OUSIF task layer', () => {
  const result = createAdapter().parseMessage(fixture);
  assert.equal(result.cluster, 'C-05');
  assert.equal(result.state, 'RUNNING');
  assert.equal(result.vendor_mapping_status, 'pending_official_interface_review');
});

test('unknown ROS or AimDK fields are not silently accepted', () => {
  const result = createAdapter().parseMessage({ message: { topic: '/unknown', state: 'RUNNING' } });
  assert.equal(result.kind, 'invalid');
});

test('task preview contains no joint, velocity or vendor control method', async () => {
  const result = await createAdapter().dispatch({ name: 'guide.start', transaction_id: 'demo-guide', payload: { route: 'demo' } });
  assert.equal(result.vendor_message.vendor_method, null);
  assert.equal(result.vendor_message.vendor_topic, null);
  assert.equal(result.vendor_message.live_valid, false);
  assert.equal(manifest.live, false);
});
