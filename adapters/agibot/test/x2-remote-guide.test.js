import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter, manifest } from '../src/agibot-aimrt.js';

test('X2 manifest separates low-frequency RPC from optional state topics', () => {
  assert.equal(manifest.live, false);
  assert.equal(manifest.interface_policy.rpc, 'low-frequency-task-only');
  assert.ok(manifest.actions.includes('guide.pause'));
  assert.ok(manifest.actions.includes('guide.resume'));
  assert.ok(manifest.actions.includes('speech.play'));
  assert.ok(manifest.unsupported.includes('高频摇杆'));
});

test('X2 guide lifecycle creates semantic RPC previews without vendor invention', async () => {
  const adapter = createAdapter();
  for (const [action, payload] of [
    ['guide.start', { route: 'demo-route', point_id: 'welcome' }],
    ['guide.pause', { reason: 'visitor' }],
    ['guide.resume', { point_id: 'welcome' }],
    ['guide.stop', { reason: 'complete' }],
  ]) {
    const result = await adapter.dispatch({ name: action, transaction_id: `x2-${action}`, payload });
    assert.equal(result.accepted, true);
    assert.equal(result.vendor_message.interface, 'ousif.x2.rpc.v1');
    assert.equal(result.vendor_message.vendor_path, null);
    assert.equal(result.vendor_message.vendor_method, null);
    assert.equal(result.vendor_message.live_valid, false);
  }
});

test('X2 speech scheduling accepts reviewed content IDs and bounded text', () => {
  const adapter = createAdapter();
  const byId = adapter.buildRemoteGuideRequest({ action: 'speech.play', transaction_id: 'speech-1', payload: { content_id: 'welcome-zh-CN' } });
  assert.equal(byId.arguments.content_id, 'welcome-zh-CN');
  const byText = adapter.buildRemoteGuideRequest({ action: 'speech.play', transaction_id: 'speech-2', payload: { text: '欢迎来到 OUSIF 示范区。' } });
  assert.equal(byText.arguments.text, '欢迎来到 OUSIF 示范区。');
  assert.throws(() => adapter.buildRemoteGuideRequest({ action: 'speech.play', transaction_id: 'speech-3', payload: {} }), /requires content_id/);
});

test('X2 rejects joystick and joint fields even when nested', () => {
  const adapter = createAdapter();
  for (const payload of [{ cmd_vel: { linear: 0.1 } }, { nested: { angular_z_rad_s: 0.2 } }, { joints: [0, 0] }, { torque: 1 }]) {
    assert.throws(() => adapter.buildRemoteGuideRequest({ action: 'guide.start', transaction_id: 'unsafe', payload: { route: 'demo', ...payload } }), /rejects motion field/);
  }
});

test('X2 guide start requires a preconfigured route or point', () => {
  assert.throws(() => createAdapter().buildRemoteGuideRequest({ action: 'guide.start', transaction_id: 'missing-route', payload: {} }), /requires a preconfigured route/);
});

test('X2 software safety stop never claims hardware emergency stop', async () => {
  const result = await createAdapter().dispatch({ name: 'safety.stop', transaction_id: 'x2-stop', payload: {} });
  assert.match(result.vendor_message.safety, /不等于硬件急停/);
  assert.match(result.vendor_message.safety, /全身卸力瘫倒/);
  assert.equal(result.vendor_message.live_valid, false);
});

test('X2 state parser handles only declared RPC or ROS2 adapter boundary', () => {
  const adapter = createAdapter();
  const state = adapter.parseMessage({ message: { interface: 'ousif.x2.state.v1', observed_at: '2026-12-05T00:00:00Z', source: 'ROS2', state: { mode: 'Ready', battery_percent: 90, task: { state: 'PAUSED' } } } });
  assert.equal(state.kind, 'state');
  assert.equal(state.properties.mode, 'Ready');
  assert.equal(state.properties.task.state, 'PAUSED');
  assert.equal(adapter.parseMessage({ message: { topic: '/cmd_vel', linear: 1 } }).kind, 'invalid');
});
