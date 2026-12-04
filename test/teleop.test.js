import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry, SimulatorAdapter } from '../src/adapters.js';
import { ConnectorService } from '../src/service.js';
import { Store } from '../src/store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
async function setup(t) {
  const store = new Store(':memory:');
  const registry = new AdapterRegistry();
  registry.register(new SimulatorAdapter());
  await registry.loadExternal([path.join(root, 'ousif-adapter-robot/src/agibot-d1-ultra.js')]);
  const service = new ConnectorService(store, registry);
  t.after(() => { service.close(); store.close(); });
  return { store, service };
}
const create = (service) => service.createTeleopSession('demo', { device_id: 'sim-agibot-d1-ultra-01', owner: 'd1-test' });
const heartbeat = (service, id, sequence, linear = 0) => service.heartbeatTeleopSession('demo', id, {
  sequence, client_sent_at: new Date().toISOString(), command: { linear_x_m_s: linear, angular_z_rad_s: 0 },
});

test('D1 session requires stand before motion and emits bounded commands', async (t) => {
  const { service } = await setup(t);
  const session = create(service);
  assert.equal(session.simulation, true);
  assert.equal(session.command_ttl_ms, 250);
  await assert.rejects(heartbeat(service, session.session_id, 1, 0.2), (error) => error.code === 'MOTION_NOT_ENABLED');
  await service.dispatchTeleopAction('demo', session.session_id, { action: 'robot.stand' });
  const result = await heartbeat(service, session.session_id, 1, 0.2);
  assert.equal(result.adapter_command.sequence, 1);
  assert.equal(result.adapter_command.linear_x_m_s, 0.2);
  assert.equal(result.adapter_command.vendor_method, null);
  assert.ok(Date.parse(result.expires_at) > Date.now());
});

test('heartbeat sequences are monotonic and heartbeats do not create audit entries', async (t) => {
  const { service, store } = await setup(t);
  const session = create(service);
  await service.dispatchTeleopAction('demo', session.session_id, { action: 'robot.stand' });
  const before = store.listAudit('demo').length;
  await heartbeat(service, session.session_id, 1, 0.2);
  await heartbeat(service, session.session_id, 2, 0);
  assert.equal(store.listAudit('demo').length, before);
  await assert.rejects(heartbeat(service, session.session_id, 2, 0), (error) => error.code === 'NON_MONOTONIC_SEQUENCE');
  await assert.rejects(heartbeat(service, session.session_id, 0, 0), (error) => error.code === 'NON_MONOTONIC_SEQUENCE');
});

test('speed violations and invalid numbers are rejected without changing sequence', async (t) => {
  const { service } = await setup(t);
  const session = create(service);
  await service.dispatchTeleopAction('demo', session.session_id, { action: 'robot.stand' });
  await assert.rejects(heartbeat(service, session.session_id, 1, 2), (error) => error.code === 'INVALID_TELEOP_COMMAND');
  const accepted = await heartbeat(service, session.session_id, 1, 0.2);
  assert.equal(accepted.sequence, 1);
  await assert.rejects(service.heartbeatTeleopSession('demo', session.session_id, {
    sequence: 2, command: { linear_x_m_s: Number.NaN, angular_z_rad_s: 0 },
  }), (error) => error.code === 'INVALID_TELEOP_COMMAND');
});

test('only one active session can hold the device control lease', async (t) => {
  const { service } = await setup(t);
  create(service);
  assert.throws(() => create(service), (error) => error.code === 'LEASE_HELD_BY_OTHER');
});

test('software stop disables motion and session release commits zero velocity', async (t) => {
  const { service, store } = await setup(t);
  const session = create(service);
  await service.dispatchTeleopAction('demo', session.session_id, { action: 'robot.stand' });
  await heartbeat(service, session.session_id, 1, 0.2);
  const stopped = await service.stopTeleopSession('demo', session.session_id, { reason: 'test-stop' });
  assert.equal(stopped.stopped, true);
  assert.equal(stopped.hardware_estop, false);
  assert.equal(stopped.session.current_command.linear_x_m_s, 0);
  await assert.rejects(heartbeat(service, session.session_id, 2, 0.2), (error) => error.code === 'MOTION_NOT_ENABLED');
  const released = await service.endTeleopSession('demo', session.session_id);
  assert.equal(released.zero_velocity_committed, true);
  assert.equal(store.getLease('demo', session.device_id), null);
  assert.ok(store.listAudit('demo').some((item) => item.event_type === 'TELEOP_SESSION_RELEASED'));
});

test('heartbeat timeout creates a zero-speed stop, releases the lease and expires the session', async (t) => {
  const { service, store } = await setup(t);
  const session = create(service);
  await service.dispatchTeleopAction('demo', session.session_id, { action: 'robot.stand' });
  await heartbeat(service, session.session_id, 1, 0.2);
  service.teleop.sessions.get(session.session_id).last_heartbeat_ms = Date.now() - 1300;
  await service.teleop.expireSessions();
  const expired = service.teleop.sessions.get(session.session_id);
  assert.equal(expired.state, 'EXPIRED');
  assert.equal(expired.current_command.linear_x_m_s, 0);
  assert.equal(store.getLease('demo', session.device_id), null);
  assert.ok(store.listAudit('demo').some((item) => item.event_type === 'TELEOP_SESSION_EXPIRED'));
  await assert.rejects(heartbeat(service, session.session_id, 2, 0), (error) => error.code === 'TELEOP_SESSION_EXPIRED');
});

test('safety stop is audited separately and never claims hardware estop', async (t) => {
  const { service, store } = await setup(t);
  const session = create(service);
  const result = await service.dispatchTeleopAction('demo', session.session_id, { action: 'safety.stop' });
  assert.equal(result.hardware_estop, false);
  const audit = store.listAudit('demo').find((item) => item.event_type === 'TELEOP_SAFETY_STOP');
  assert.equal(audit.payload.hardware_estop, false);
  assert.equal(audit.payload.vendor_message.primitive, 'stop_and_lie');
});

test('teleop API is tenant-scoped', async (t) => {
  const { service } = await setup(t);
  const session = create(service);
  await assert.rejects(service.heartbeatTeleopSession('other', session.session_id, {
    sequence: 1, command: { linear_x_m_s: 0, angular_z_rad_s: 0 },
  }), (error) => error.code === 'TELEOP_SESSION_NOT_FOUND');
});
