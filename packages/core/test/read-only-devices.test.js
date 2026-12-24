// A physical test device can report its state, and nothing the connector offers can act on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { AdapterRegistry, createDefaultRegistry, SimulatorAdapter } from '../src/adapters.js';
import { ACTIONS } from '../src/contract.js';
import { ConnectorService } from '../src/service.js';
import { Store } from '../src/store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const code = (expected) => (error) => { assert.equal(error.code, expected, error.message); return true; };
const D1 = { device_id: 'd1-ultra-lab-01', name: 'D1 Ultra 实验室 01', profile_id: 'agibot-d1-ultra-highlevel', adapter_id: 'agibot-d1-ultra', simulation: false };

async function setup(t, live = 'true') {
  process.env.OUSIF_ALLOW_LIVE = live;
  const store = new Store(':memory:');
  const registry = new AdapterRegistry();
  registry.register(new SimulatorAdapter());
  await registry.loadExternal([path.join(root, 'adapters/agibot/src/index.js'), path.join(root, 'adapters/agibot/src/agibot-d1-ultra.js')]);
  const service = new ConnectorService(store, registry);
  t.after(() => { service.close(); store.close(); delete process.env.OUSIF_ALLOW_LIVE; delete process.env.OUSIF_LIVE_OFFLINE_AFTER_MS; });
  return { store, service };
}
const report = (service, payload = { battery_percent: 76 }) => service.reportTelemetry('demo', { device_id: D1.device_id, message_id: crypto.randomUUID(), payload });
const shown = (service) => service.devices('demo').find((device) => device.device_id === D1.device_id);

test('a deployment without live access refuses a physical device', async (t) => {
  const { service } = await setup(t, 'false');
  assert.throws(() => service.register('demo', D1), code('LIVE_DEVICE_DISABLED'));
  assert.equal(service.system('demo').simulation_only, true);
});

test('a physical device starts at the first gate, read-only and offline, whatever the request says', async (t) => {
  const { service } = await setup(t);
  const device = service.register('demo', { ...D1, gate_state: 'OPERATION_READY', health: 'ONLINE', access: 'CONTROL' });
  assert.equal(device.gate_state, 'TECH_IDENTIFIED');
  assert.equal(device.access, 'READ_ONLY');
  assert.equal(device.health, 'OFFLINE');
  assert.equal(service.system('demo').simulation_only, false);
});

test('a physical device is online only while telemetry keeps arriving', async (t) => {
  const { service } = await setup(t);
  process.env.OUSIF_LIVE_OFFLINE_AFTER_MS = '60';
  service.register('demo', D1);
  report(service, { battery_percent: 76, simulation: true, received_at: '2030-01-01T00:00:00Z' });
  assert.equal(shown(service).health, 'ONLINE');
  assert.equal(shown(service).telemetry.simulation, false);
  assert.ok(Date.parse(shown(service).telemetry.received_at) < Date.parse('2030-01-01'), 'the receive time comes from the connector, not from the sender');
  service.register('demo', D1);
  await sleep(120);
  assert.equal(shown(service).health, 'OFFLINE');
  assert.ok(shown(service).telemetry_age_ms >= 100);
  assert.equal(service.system('demo').metrics.online, service.devices('demo').filter((device) => device.health === 'ONLINE').length);
});

test('every command to a physical device is refused and audited, the software stop included', async (t) => {
  const { service, store } = await setup(t);
  service.register('demo', D1);
  report(service);
  for (const action of ACTIONS) {
    await assert.rejects(service.dispatch('demo', { device_id: D1.device_id, action, issuer: 'operator' }), code('LIVE_CONTROL_UNAVAILABLE'), action);
  }
  assert.throws(() => service.acquireLease('demo', { device_id: D1.device_id, owner: 'operator' }), code('LIVE_CONTROL_UNAVAILABLE'));
  assert.throws(() => service.createTeleopSession('demo', { device_id: D1.device_id }), code('LIVE_TELEOP_DISABLED'));
  assert.equal(service.tasks('demo').filter((task) => task.device_id === D1.device_id).length, 0, 'no transaction exists that could later show a simulated success');
  const refused = store.listAudit('demo').filter((item) => item.event_type === 'LIVE_COMMAND_REFUSED');
  assert.ok(refused.length >= ACTIONS.size);
  assert.ok(refused.some((item) => item.payload.action === 'safety.stop'));
});

test('a device of a vendor without an adapter of its own is registered through the built-in read-only one', async (t) => {
  const adapters = process.env.OUSIF_ADAPTER_PATHS;
  delete process.env.OUSIF_ADAPTER_PATHS;
  const services = [];
  t.after(() => { services.forEach((service) => { service.close(); service.store.close(); }); delete process.env.OUSIF_ALLOW_LIVE; if (adapters !== undefined) process.env.OUSIF_ADAPTER_PATHS = adapters; });
  const start = async (live) => { process.env.OUSIF_ALLOW_LIVE = live; services.push(new ConnectorService(new Store(':memory:'), await createDefaultRegistry())); return services.at(-1); };
  const rover = { device_id: 'acme-r2-lab-01', name: 'ACME R2 实验室 01', vendor: 'ACME', model: 'R2', device_class: 'UGV', profile_id: 'acme-r2', adapter_id: 'ousif-edge-readonly', simulation: false };

  const closed = await start('false');
  assert.deepEqual(closed.adapters().filter((adapter) => adapter.live), [], 'a simulation-only deployment lists no adapter for physical devices');
  assert.throws(() => closed.register('demo', rover), code('LIVE_DEVICE_DISABLED'), 'the reason is the deployment, not a missing adapter');

  const lab = await start('true');
  const device = lab.register('demo', rover);
  assert.deepEqual([device.vendor, device.model, device.access], ['ACME', 'R2', 'READ_ONLY']);
  await assert.rejects(lab.dispatch('demo', { device_id: rover.device_id, action: 'status.query', issuer: 'operator' }), code('LIVE_CONTROL_UNAVAILABLE'));
  lab.register('demo', { ...rover, device_id: 'sim-acme-r2', simulation: true });
  await assert.rejects(lab.dispatch('demo', { device_id: 'sim-acme-r2', action: 'status.query', issuer: 'operator' }), code('ACTION_NOT_SUPPORTED'), 'a simulated device gets no receipt from it either');
});

test('a device_id cannot switch between simulated and physical', async (t) => {
  const { service } = await setup(t);
  service.register('demo', D1);
  assert.throws(() => service.register('demo', { ...D1, simulation: true }), code('DEVICE_MODE_CONFLICT'));
  assert.throws(() => service.register('demo', { ...D1, simulation: undefined }), code('DEVICE_MODE_CONFLICT'));
  assert.throws(() => service.register('demo', { ...D1, device_id: 'sim-agibot-d1-ultra-01' }), code('DEVICE_MODE_CONFLICT'));
});

test('an onboarding session cannot replace a physical device that was registered meanwhile', async (t) => {
  const { service } = await setup(t);
  const session = service.createOnboarding('demo', { device_type: 'ousif.robot-dog', device_id: D1.device_id, name: '模拟机器狗' });
  service.selfCheckOnboarding('demo', session.session_id);
  service.register('demo', D1);
  await assert.rejects(service.connectOnboarding('demo', session.session_id), code('DEVICE_MODE_CONFLICT'));
  assert.equal(shown(service).simulation, false);
});

test('vendor messages of a physical device do not enter through the simulated parsers', async (t) => {
  const { service } = await setup(t);
  service.register('demo', D1);
  const message = { interface: 'ousif.d1.state.v1', observed_at: new Date().toISOString(), state: { battery_percent: 80 } };
  assert.throws(() => service.ingestVendor('demo', 'agibot-d1-ultra', { device_id: D1.device_id, message }), code('INGEST_NOT_SUPPORTED'));
  assert.throws(() => service.register('demo', { ...D1, device_id: 'd1-ultra-lab-02', profile_digest: 'abc' }), code('INVALID_PROFILE_DIGEST'));
});

const server = path.join(root, 'packages/core/src/server.js');
test('the server does not start with live access and without an API key', () => {
  const env = { ...process.env, PORT: '0', OUSIF_DB: ':memory:', OUSIF_ALLOW_LIVE: 'true', OUSIF_API_KEY: '' };
  const result = spawnSync(process.execPath, [server], { env, encoding: 'utf8', timeout: 20_000 });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /requires OUSIF_API_KEY/);
});

test('over HTTP, an edge agent registers and reports with the API key, and a stop answers 409', async (t) => {
  const env = { ...process.env, PORT: '0', HOST: '127.0.0.1', OUSIF_DB: ':memory:', OUSIF_ALLOW_LIVE: 'true', OUSIF_API_KEY: 'lab-key',
    OUSIF_ADAPTER_PATHS: path.join(root, 'adapters/agibot/src/agibot-d1-ultra.js') };
  const child = spawn(process.execPath, ['--input-type=module', '-e', `const { server } = await import(${JSON.stringify(server)}); server.listening || await new Promise((r) => server.once('listening', r)); console.log('PORT=' + server.address().port);`], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  let output = '';
  while (!/PORT=\d+/.test(output)) output += (await once(child.stdout, 'data'))[0];
  const base = `http://127.0.0.1:${output.match(/PORT=(\d+)/)[1]}`;
  const call = async (method, route, body, key = 'lab-key') => {
    const response = await fetch(`${base}/connector/v1/demo${route}`, { method, headers: { 'Content-Type': 'application/json', ...(key ? { 'X-API-Key': key } : {}) }, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await fetch(`${base}/healthz`).then((response) => response.json())).simulation_only, false);
  assert.equal((await call('POST', '/devices', D1, null)).status, 401);
  assert.equal((await call('POST', '/devices', D1)).status, 201);
  assert.equal((await call('POST', '/telemetry', { device_id: D1.device_id, message_id: 'm-1', payload: { battery_percent: 76 } })).status, 200);
  assert.equal((await call('GET', '/devices')).body.data.find((device) => device.device_id === D1.device_id).health, 'ONLINE');
  const stop = await call('POST', '/tasks', { device_id: D1.device_id, action: 'safety.stop', issuer: 'operator' });
  assert.equal(stop.status, 409);
  assert.equal(stop.body.error.code, 'LIVE_CONTROL_UNAVAILABLE');
  assert.match(stop.body.error.message, /遥控器或急停/);
});
