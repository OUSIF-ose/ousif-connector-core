import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter, manifest } from '../src/agibot-d1-ultra.js';

test('D1 profile is HighLevel-only and never implies ROS, navigation or live control', () => {
  assert.equal(manifest.live, false);
  assert.equal(manifest.teleop.heartbeat_hz, 20);
  assert.equal(manifest.teleop.command_ttl_ms, 250);
  assert.ok(manifest.unsupported.some((item) => item.includes('ROS')));
  assert.ok(manifest.unsupported.some((item) => item.includes('LowLevel')));
  assert.ok(manifest.unsupported.some((item) => item.includes('自动回充')));
});

test('D1 teleop command includes sequence, TTL and bounded velocity', () => {
  const command = createAdapter().buildTeleopCommand({ sequence: 7, linear_x_m_s: 0.2, angular_z_rad_s: -0.1 });
  assert.equal(command.sequence, 7);
  assert.equal(command.ttl_ms, 250);
  assert.equal(command.heartbeat_hz, 20);
  assert.equal(command.vendor_method, null);
});

test('D1 rejects excessive speed instead of silently clamping it', () => {
  assert.throws(() => createAdapter().buildTeleopCommand({ sequence: 1, linear_x_m_s: 1.2, angular_z_rad_s: 0 }), /speed limit/);
  assert.throws(() => createAdapter().buildTeleopCommand({ sequence: 2, linear_x_m_s: 0, angular_z_rad_s: 0.7 }), /angular speed limit/);
});

test('D1 rejects unconfirmed lateral motion and non-finite input', () => {
  assert.throws(() => createAdapter().buildTeleopCommand({ sequence: 1, linear_x_m_s: 0, angular_z_rad_s: 0, lateral_y_m_s: 0.1 }), /lateral motion/);
  assert.throws(() => createAdapter().buildTeleopCommand({ sequence: 1, linear_x_m_s: Number.NaN, angular_z_rad_s: 0 }), /finite numbers/);
});

test('D1 safety stop is a stop-and-lie simulation, not a hardware estop claim', async () => {
  const result = await createAdapter().dispatch({ name: 'safety.stop', transaction_id: 'd1-stop', payload: {} });
  assert.equal(result.vendor_message.primitive, 'stop_and_lie');
  assert.equal(result.vendor_message.live_valid, false);
  assert.match(result.vendor_message.safety, /实机急停仍须/);
});

test('D1 state parser accepts only the declared boundary and keeps SDK control state', () => {
  const adapter = createAdapter();
  const parsed = adapter.parseMessage({ message: { interface: 'ousif.d1.state.v1', observed_at: '2026-12-05T00:00:00Z', state: { battery_percent: 80, sdk_control_active: true, rpy: [0, 0, 0] } } });
  assert.equal(parsed.kind, 'telemetry');
  assert.equal(parsed.properties.sdk_control_active, true);
  assert.equal(parsed.source_rate_hz, 50);
  assert.equal(adapter.parseMessage({ message: { state: {} } }).kind, 'invalid');
});
