import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry, SimulatorAdapter } from '../src/adapters.js';
import { makeEnvelope, validateEnvelope } from '../src/contract.js';
import { ConnectorService } from '../src/service.js';
import { Store } from '../src/store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const adapterPaths = [
  path.join(root, 'adapters/dji-cloud/src/index.js'),
  path.join(root, 'adapters/delivery-workflow/src/index.js'),
  path.join(root, 'adapters/agibot/src/index.js'),
  path.join(root, 'adapters/agibot/src/agibot-d1-ultra.js'),
];
async function setup(t) {
  const store = new Store(':memory:');
  const registry = new AdapterRegistry();
  registry.register(new SimulatorAdapter());
  await registry.loadExternal(adapterPaths);
  await registry.initializeAll();
  const service = new ConnectorService(store, registry);
  t.after(() => { service.close(); store.close(); });
  return { store, registry, service };
}
async function dispatchWithLease(service, input = {}) {
  const deviceId = input.device_id || 'sim-ugv-01';
  const lease = service.acquireLease('demo', { device_id: deviceId, owner: 'test-operator', ttl_seconds: 60 });
  return service.dispatch('demo', { device_id: deviceId, action: 'inspection.start', issuer: 'test-operator', lease_id: lease.lease_id, lease_generation: lease.generation, ...input });
}

test('demo registry contains six explicitly simulated devices', async (t) => {
  const { service } = await setup(t);
  const devices = service.devices('demo');
  assert.equal(devices.length, 6);
  assert.ok(devices.some((device) => device.device_id === 'sim-agibot-d1-ultra-01'));
  assert.ok(devices.every((device) => device.simulation === true));
  assert.equal(service.system('demo').simulation_only, true);
});
test('tenant data is isolated', async (t) => {
  const { service } = await setup(t);
  assert.equal(service.devices('other').length, 0);
});
test('live device registration is disabled by default', async (t) => {
  const { service } = await setup(t);
  assert.throws(() => service.register('demo', { device_id: 'live-1', name: 'live', profile_id: 'x', adapter_id: 'ousif-simulator', simulation: false }), (error) => error.code === 'LIVE_DEVICE_DISABLED');
});
test('invalid data level is rejected', async (t) => {
  const { service } = await setup(t);
  assert.throws(() => service.register('demo', { device_id: 'sim-x', name: 'x', profile_id: 'x', adapter_id: 'ousif-simulator', data_level: 'D1' }), (error) => error.code === 'INVALID_DATA_LEVEL');
});
test('telemetry requires a registered device', async (t) => {
  const { service } = await setup(t);
  assert.throws(() => service.reportTelemetry('demo', { device_id: 'missing', message_id: 'm1' }), (error) => error.code === 'DEVICE_NOT_FOUND');
});
test('duplicate telemetry is idempotent', async (t) => {
  const { service } = await setup(t);
  const input = { device_id: 'sim-ugv-01', message_id: 'telemetry-1', sequence: 1, payload: { battery_percent: 80 } };
  assert.equal(service.reportTelemetry('demo', input).duplicate, false);
  assert.equal(service.reportTelemetry('demo', input).duplicate, true);
});
test('control without a lease is rejected', async (t) => {
  const { service } = await setup(t);
  await assert.rejects(service.dispatch('demo', { device_id: 'sim-ugv-01', action: 'inspection.start' }), (error) => error.code === 'VALID_LEASE_REQUIRED');
});
test('valid lease permits a simulated command acceptance', async (t) => {
  const { service } = await setup(t);
  const task = await dispatchWithLease(service);
  assert.equal(task.state, 'ACCEPTED');
  assert.equal(task.simulation, true);
  assert.equal(task.result.evidence_type, 'SIMULATED_ACCEPTANCE');
});
test('same transaction and same payload returns the existing task', async (t) => {
  const { service } = await setup(t);
  const lease = service.acquireLease('demo', { device_id: 'sim-ugv-01', owner: 'test-operator' });
  const input = { device_id: 'sim-ugv-01', action: 'inspection.start', transaction_id: 'transaction-0001', issuer: 'test-operator', lease_id: lease.lease_id, lease_generation: lease.generation, payload: { zone: 'a' } };
  const first = await service.dispatch('demo', input);
  await new Promise((resolve) => setTimeout(resolve, 12));
  const second = await service.dispatch('demo', input);
  assert.equal(second.transaction_id, first.transaction_id);
  assert.equal(second.duplicate, true);
});
test('same transaction with different payload is rejected', async (t) => {
  const { service } = await setup(t);
  const lease = service.acquireLease('demo', { device_id: 'sim-ugv-01', owner: 'test-operator' });
  const input = { device_id: 'sim-ugv-01', action: 'inspection.start', transaction_id: 'transaction-0002', issuer: 'test-operator', lease_id: lease.lease_id, lease_generation: lease.generation, payload: { zone: 'a' } };
  await service.dispatch('demo', input);
  await assert.rejects(service.dispatch('demo', { ...input, payload: { zone: 'b' } }), (error) => error.code === 'CONFLICTING_RETRY');
});
test('another owner cannot take an active lease', async (t) => {
  const { service } = await setup(t);
  service.acquireLease('demo', { device_id: 'sim-ugv-01', owner: 'owner-a' });
  assert.throws(() => service.acquireLease('demo', { device_id: 'sim-ugv-01', owner: 'owner-b' }), (error) => error.code === 'LEASE_HELD_BY_OTHER');
});
test('a released device receives a higher fencing generation', async (t) => {
  const { service } = await setup(t);
  const first = service.acquireLease('demo', { device_id: 'sim-ugv-01', owner: 'owner-a' });
  service.releaseLease('demo', { lease_id: first.lease_id, owner: 'owner-a', device_id: first.device_id });
  const second = service.acquireLease('demo', { device_id: 'sim-ugv-01', owner: 'owner-b' });
  assert.equal(second.generation, first.generation + 1);
});
test('terminal result releases the task lease', async (t) => {
  const { service, store } = await setup(t);
  const task = await dispatchWithLease(service);
  const result = service.reportResult('demo', { transaction_id: task.transaction_id, state: 'SUCCEEDED', result: { ok: true } });
  assert.equal(result.state, 'SUCCEEDED');
  assert.equal(store.getLease('demo', task.device_id), null);
});
test('terminal tasks are immutable except exact idempotent reads', async (t) => {
  const { service } = await setup(t);
  const task = await dispatchWithLease(service);
  service.reportResult('demo', { transaction_id: task.transaction_id, state: 'SUCCEEDED', result: { ok: true } });
  assert.equal(service.reportResult('demo', { transaction_id: task.transaction_id, state: 'SUCCEEDED', result: { ok: true } }).duplicate, true);
  assert.throws(() => service.reportResult('demo', { transaction_id: task.transaction_id, state: 'FAILED' }), (error) => error.code === 'TASK_ALREADY_TERMINAL');
});
test('UNKNOWN keeps the lease and permits later reconciliation', async (t) => {
  const { service, store } = await setup(t);
  const task = await dispatchWithLease(service);
  const unknown = service.reportResult('demo', { transaction_id: task.transaction_id, state: 'UNKNOWN' });
  assert.equal(unknown.state, 'UNKNOWN');
  assert.ok(store.getLease('demo', task.device_id));
  assert.equal(service.reportResult('demo', { transaction_id: task.transaction_id, state: 'SUCCEEDED' }).state, 'SUCCEEDED');
});
test('expired commands are rejected before adapter dispatch', async (t) => {
  const { service } = await setup(t);
  await assert.rejects(dispatchWithLease(service, { expires_at: '2020-01-01T00:00:00Z' }), (error) => error.code === 'COMMAND_EXPIRED');
});
test('adapter capability declarations are enforced', async (t) => {
  const { service } = await setup(t);
  await assert.rejects(service.dispatch('demo', { device_id: 'sim-dji-m30-01', action: 'safety.stop' }), (error) => error.code === 'ACTION_NOT_SUPPORTED');
});
test('scenario S1 produces two simulated tasks, not a real-flight claim', async (t) => {
  const { service } = await setup(t);
  const result = await service.runScenario('demo', 'S1');
  assert.equal(result.tasks.length, 2);
  assert.equal(result.simulation, true);
  assert.ok(result.tasks.every((task) => task.simulation && task.state === 'ACCEPTED'));
});
test('DJI OSD fixture enters through the adapter boundary', async (t) => {
  const { service } = await setup(t);
  const result = service.ingestVendor('demo', 'dji-cloud', { device_id: 'sim-dji-m30-01', topic: 'thing/product/SIM/osd', message: { data: { latitude: 22.5, longitude: 114.0, battery: { capacity_percent: 90 } } } });
  assert.equal(result.parsed.kind, 'telemetry');
  assert.equal(result.parsed.battery_percent, 90);
});
test('delivery workflow rejects an incomplete handoff before valid telemetry storage', async (t) => {
  const { service, store } = await setup(t);
  assert.throws(() => service.ingestVendor('demo', 'meituan-delivery', { device_id: 'sim-meituan-delivery-01', message: { state: 'IN_TRANSIT' } }), (error) => error.code === 'VENDOR_MESSAGE_UNSUPPORTED');
  assert.ok(store.listAudit('demo').some((item) => item.event_type === 'VENDOR_MESSAGE_REJECTED'));
});
test('robot boundary does not invent a vendor method', async (t) => {
  const { service, registry } = await setup(t);
  const task = await service.dispatch('demo', { device_id: 'sim-agibot-x2-01', action: 'status.query' });
  assert.equal(task.result.acceptance.vendor_message.vendor_method, null);
  assert.equal(registry.get('agibot-aimrt').manifest.live, false);
});
test('envelope validation catches missing fields and expiry', () => {
  assert.throws(() => validateEnvelope({}), (error) => error.code === 'MISSING_ENVELOPE_FIELDS');
  const envelope = makeEnvelope({ name: 'status.query', source: { id: 'op', tenant_id: 'demo', kind: 'operator' }, target: { id: 'dev', tenant_id: 'demo', kind: 'device' } });
  assert.equal(validateEnvelope(envelope).spec_version, '1.0');
  envelope.expires_at = '2020-01-01T00:00:00Z';
  assert.throws(() => validateEnvelope(envelope), (error) => error.code === 'MESSAGE_EXPIRED');
});
test('all external demo adapters explicitly disable live operation', async (t) => {
  const { registry } = await setup(t);
  for (const id of ['dji-cloud', 'meituan-delivery', 'agibot-aimrt', 'agibot-d1-ultra']) {
    assert.equal(registry.get(id).manifest.live, false);
    assert.equal(registry.get(id).manifest.status, 'simulation-ready');
  }
});
test('explicit DELETE journaling works for restricted container runtimes', (t) => {
  const previous = process.env.OUSIF_SQLITE_JOURNAL;
  process.env.OUSIF_SQLITE_JOURNAL = 'DELETE';
  t.after(() => { if (previous === undefined) delete process.env.OUSIF_SQLITE_JOURNAL; else process.env.OUSIF_SQLITE_JOURNAL = previous; });
  const store = new Store(':memory:');
  t.after(() => store.close());
  assert.equal(store.journalMode, 'DELETE');
  assert.equal(store.listDevices('demo').length, 6);
});
