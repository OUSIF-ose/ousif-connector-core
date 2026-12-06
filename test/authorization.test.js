import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AdapterRegistry, SimulatorAdapter } from '../src/adapters.js';
import { AuthorizationManager } from '../src/authorization.js';
import { ConnectorService } from '../src/service.js';
import { Store } from '../src/store.js';

const X2 = 'sim-agibot-x2-01';
const D1 = 'sim-agibot-d1-ultra-01';
function setup(t) {
  let timestamp = Date.now();
  const store = new Store(':memory:');
  const registry = new AdapterRegistry();
  for (const id of ['ousif-simulator', 'agibot-aimrt', 'agibot-d1-ultra', 'dji-cloud', 'meituan-delivery']) registry.register(new SimulatorAdapter({ id }));
  const service = new ConnectorService(store, registry);
  service.authorization = new AuthorizationManager(store, registry, { clock: () => timestamp });
  t.after(() => { service.close(); store.close(); });
  const advance = (ms) => { timestamp += ms; };
  const issue = (deviceId = X2, capabilities = ['status.query']) => service.issueAuthorization('demo', { device_id: deviceId, operator_id: 'operator.demo', capabilities });
  const proof = (nonce = 'nonce-000001') => ({ device_id: X2, mode: 'offline', action: 'status.query', operator_id: 'operator.demo', device_time: new Date(timestamp).toISOString(), revocation_observed_at: new Date(timestamp).toISOString(), nonce, boot_sequence: 1 });
  return { store, service, advance, issue, proof, now: () => timestamp };
}

test('simulated authorization binds device, operator, profile digest and explicit limits', (t) => {
  const { service, issue } = setup(t);
  const auth = issue(X2, ['status.query', 'speech.play']);
  assert.equal(auth.profile_digest.length, 64);
  assert.equal(auth.signature_state, 'SIMULATED_AUTHORIZATION');
  assert.equal(auth.trust_state, 'SIMULATED_UNTRUSTED');
  assert.equal(auth.live_device_authorized, false);
  assert.equal(auth.max_offline_seconds, 120);
  assert.equal(auth.max_clock_skew_ms, 250);
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, { device_id: X2, action: 'speech.play' }).allow, true);
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, { device_id: X2, action: 'delivery.start' }).reason, 'ACTION_NOT_AUTHORIZED');
  assert.throws(() => service.getAuthorization('other', auth.authorization_id), (error) => error.code === 'AUTHORIZATION_NOT_FOUND');
});

test('offline expiration, clock error, stale revocation cache and forged online anchor fail closed', (t) => {
  const { service, issue, proof, advance, now } = setup(t);
  const auth = service.issueAuthorization('demo', { device_id: X2, operator_id: 'operator.demo', capabilities: ['status.query'], max_offline_seconds: 1 });
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, proof()).allow, true);
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, { ...proof('nonce-clock-02'), device_time: new Date(now() + 1000).toISOString() }).reason, 'CLOCK_SKEW_EXCEEDED');
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, { ...proof('nonce-stale-03'), revocation_observed_at: new Date(now() - 20_000).toISOString() }).reason, 'REVOCATION_CACHE_EXPIRED');
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, { ...proof('nonce-anchor-04'), last_online_at: new Date(now() - 100).toISOString() }).reason, 'ONLINE_ANCHOR_MISMATCH');
  advance(2000);
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, proof('nonce-expired-05')).reason, 'OFFLINE_WINDOW_EXPIRED');
  assert.equal(issue().access_mode, 'SIMULATED_OFFLINE');
});

test('nonce cannot be replayed within a device boot, including through a coordination domain', (t) => {
  const { service, issue, proof } = setup(t);
  const auth = issue();
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, proof('nonce-replay-01')).allow, true);
  const duplicate = service.verifyAuthorization('demo', auth.authorization_id, proof('nonce-replay-01'));
  assert.equal(duplicate.allow, false);
  assert.equal(duplicate.reason, 'REPLAY_DETECTED');
});

test('profile binding changes, revocation and reconnection are independently checked', (t) => {
  const { store, service, issue, proof, advance } = setup(t);
  const changed = issue();
  const device = store.getDevice('demo', X2);
  store.registerDevice('demo', { ...device, profile_id: 'changed-profile' });
  assert.equal(service.verifyAuthorization('demo', changed.authorization_id, { device_id: X2 }).reason, 'PROFILE_DIGEST_MISMATCH');
  store.registerDevice('demo', device);
  const auth = service.issueAuthorization('demo', { device_id: X2, operator_id: 'operator.demo', max_offline_seconds: 1 });
  advance(2000);
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, proof('nonce-offline-06')).reason, 'OFFLINE_WINDOW_EXPIRED');
  const recovered = service.verifyAuthorization('demo', auth.authorization_id, { device_id: X2, mode: 'online', reconnected: true });
  assert.equal(recovered.allow, true);
  assert.equal(recovered.reconnected, true);
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, proof('nonce-recovered-07')).allow, true);
  service.revokeAuthorization('demo', auth.authorization_id, { operator_id: 'operator.demo' });
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, { device_id: X2, mode: 'online' }).reason, 'AUTHORIZATION_REVOKED');
  assert.equal(service.verifyAuthorization('demo', auth.authorization_id, { ...proof('nonce-revoked-08'), revocation_observed_at: new Date().toISOString() }).reason, 'AUTHORIZATION_REVOKED');
  assert.equal(service.revokeAuthorization('demo', auth.authorization_id, {}).duplicate, true);
});

test('unadapted devices require connector relay and cannot acquire offline execution permission', (t) => {
  const { service, proof } = setup(t);
  assert.throws(() => service.issueAuthorization('demo', { device_id: 'sim-dji-m30-01', operator_id: 'operator.demo', access_mode: 'SIMULATED_OFFLINE' }), (error) => error.code === 'OFFLINE_REQUIRES_CONNECTOR_RELAY');
  const auth = service.issueAuthorization('demo', { device_id: 'sim-dji-m30-01', operator_id: 'operator.demo' });
  assert.equal(auth.access_mode, 'CONNECTOR_RELAY');
  assert.equal(auth.connector_required, true);
  const decision = service.verifyAuthorization('demo', auth.authorization_id, { ...proof('nonce-relay-0001'), device_id: 'sim-dji-m30-01' });
  assert.equal(decision.allow, false);
  assert.equal(decision.reason, 'OFFLINE_REQUIRES_CONNECTOR_RELAY');
});

test('coordination validates every member, audience, role and atomic replay receipt', (t) => {
  const { service } = setup(t);
  const commander = issueCommander(service);
  const performer = service.issueAuthorization('demo', { device_id: D1, operator_id: 'operator.d1', capabilities: ['performance.jump', 'speech.play'] });
  const domain = service.createCoordinationDomain('demo', { name: '离线马戏策略演示', scene_id: 'S4', operator_id: 'operator.demo', work_zone: { zone_id: 'sim-zone-s4' }, members: [{ device_id: X2, role: 'COMMANDER', authorization_id: commander.authorization_id }, { device_id: D1, role: 'PERFORMER', authorization_id: performer.authorization_id }] });
  assert.equal(domain.work_zone.verified_on_device, false);
  assert.equal(domain.live_devices_connected, false);
  const receipts = [
    { device_id: X2, action: 'speech.play', nonce: 'x2-domain-0001', boot_sequence: 1 },
    { device_id: D1, action: 'performance.jump', nonce: 'd1-domain-0001', boot_sequence: 1 },
  ].map((item) => ({ ...item, device_time: new Date().toISOString(), revocation_observed_at: new Date().toISOString() }));
  const executed = service.executeCoordinationDomain('demo', domain.domain_id, { mode: 'offline', receipts });
  assert.equal(executed.state, 'SIMULATED_ACCEPTED');
  assert.equal(executed.decisions.length, 2);
  assert.equal(executed.decisions.every((item) => item.allow), true);
  const replay = service.executeCoordinationDomain('demo', domain.domain_id, { mode: 'offline', receipts });
  assert.equal(replay.executed, false);
  assert.equal(replay.decisions[0].reason, 'REPLAY_DETECTED');
  const role = service.executeCoordinationDomain('demo', domain.domain_id, { mode: 'offline', receipts: receipts.map((item, index) => ({ ...item, action: index === 0 ? 'performance.jump' : 'speech.play', nonce: `role-nonce-000${index}` })) });
  assert.equal(role.executed, false);
  assert.ok(role.decisions.some((item) => item.reason === 'ROLE_ACTION_FORBIDDEN'));
  const missing = service.executeCoordinationDomain('demo', domain.domain_id, { mode: 'offline', receipts: receipts.slice(0, 1).map((item) => ({ ...item, nonce: 'missing-member-01' })) });
  assert.equal(missing.executed, false);
  assert.equal(missing.decisions.at(-1).reason, 'DEVICE_BINDING_MISMATCH');
});
function issueCommander(service) {
  return service.issueAuthorization('demo', { device_id: X2, operator_id: 'operator.x2', capabilities: ['speech.play', 'performance.jump'] });
}

test('northbound task plans select capabilities without granting execution; candidate adapters stay inert', (t) => {
  const { service } = setup(t);
  const plan = service.planNorthbound('demo', { task_system_id: 'city-ops', operator_id: 'operator.dispatch', scene_id: 'S1', required_actions: ['status.query'], access_mode: 'offline' });
  assert.equal(plan.execution_granted, false);
  assert.equal(plan.authorization_required, true);
  assert.ok(plan.eligible_device_ids.includes('sim-ugv-01'));
  assert.ok(!plan.eligible_device_ids.includes('sim-dji-m30-01'));
  const candidate = service.registerModelAdapter('demo', { vendor: 'Example', model_id: 'R-01', protocol: 'HTTPS / JSON', version: '1.0', operator_id: 'operator.integrator', actions: ['status.query'] });
  assert.equal(candidate.state, 'REVIEW_REQUIRED');
  assert.equal(candidate.connect_enabled, false);
  assert.equal(candidate.dispatch_enabled, false);
  assert.throws(() => service.registry.get(candidate.adapter_id), (error) => error.code === 'ADAPTER_NOT_FOUND');
  assert.equal(service.registerModelAdapter('demo', { vendor: 'Example', model_id: 'R-01', protocol: 'HTTPS / JSON', version: '1.0', operator_id: 'operator.integrator', actions: ['status.query'] }).duplicate, true);
});

test('domain records and anti-replay receipts survive JSON snapshot restart and old snapshots remain readable', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-authorization-snapshot-'));
  const file = path.join(directory, 'ousif.db');
  let store = new Store(file, { snapshot: true });
  t.after(() => { if (store) store.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  store.saveDomainRecord('demo', 'authorizations', 'auth-persisted', { authorization_id: 'auth-persisted', status: 'ACTIVE' });
  assert.equal(store.claimOfflineReceipt('demo', { receipt_id: 'receipt-persisted', authorization_id: 'auth-persisted', device_id: X2, nonce: 'nonce-persisted' }), true);
  assert.equal(store.claimOfflineReceipt('demo', { receipt_id: 'receipt-persisted', authorization_id: 'auth-persisted', device_id: X2, nonce: 'nonce-persisted' }), false);
  store.close();
  store = new Store(file, { snapshot: true });
  assert.equal(store.getDomainRecord('demo', 'authorizations', 'auth-persisted').status, 'ACTIVE');
  assert.equal(store.getDomainRecord('other', 'authorizations', 'auth-persisted'), null);
  assert.equal(store.claimOfflineReceipt('demo', { receipt_id: 'receipt-persisted', authorization_id: 'auth-persisted', device_id: X2, nonce: 'nonce-persisted' }), false);
  store.close();
  fs.writeFileSync(`${file}.snapshot.json`, JSON.stringify({ version: 1, tables: { devices: [] } }));
  store = new Store(file, { snapshot: true });
  assert.equal(store.listDomainRecords('demo', 'authorizations').length, 0);
});
