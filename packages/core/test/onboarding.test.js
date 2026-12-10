import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry, SimulatorAdapter } from '../src/adapters.js';
import { ConnectorService } from '../src/service.js';
import { Store } from '../src/store.js';
import { PROFILE_PATH, profileDigest } from '../src/device-profile.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const adapterPaths = [
  path.join(root, 'adapters/dji-cloud/src/index.js'),
  path.join(root, 'adapters/delivery-workflow/src/index.js'),
  path.join(root, 'adapters/agibot/src/index.js'),
  path.join(root, 'adapters/agibot/src/agibot-d1-ultra.js'),
];
async function setup(t, store = new Store(':memory:')) {
  const registry = new AdapterRegistry();
  registry.register(new SimulatorAdapter());
  await registry.loadExternal(adapterPaths);
  await registry.initializeAll();
  const service = new ConnectorService(store, registry);
  t.after(() => { service.close(); store.close(); });
  return { store, registry, service };
}
const baseInput = (id = 'sim-onboard-test-01', type = 'ousif.ugv') => ({
  device_type: type, device_id: id, name: '接入测试设备', vendor: 'TEST', model: 'SIM-1', parameters: {},
});

test('onboarding catalog covers heterogeneous device classes and discovery paths', async (t) => {
  const { service } = await setup(t);
  const catalog = service.onboardingCatalog('demo');
  for (const deviceClass of ['UAV', 'UGV', 'ROBOT_DOG', 'ROBOT', 'SERVICE_ROBOT', 'USV', 'UUV', 'INDOOR_ROBOT', 'INFRA']) {
    assert.ok(catalog.device_types.some((type) => type.device_class === deviceClass));
  }
  assert.equal(catalog.discovery.profile_path, PROFILE_PATH);
  assert.deepEqual(catalog.gate_flow, ['TECH_IDENTIFIED', 'CAPABILITY_VERIFIED', 'REGULATORY_READY', 'SCENE_AUTHORIZED', 'OPERATION_READY']);
});

test('custom device type supports required and optional parameters and rejects credentials', async (t) => {
  const { service } = await setup(t);
  const type = service.createDeviceType('demo', {
    type_id: 'custom.underwater_test', label: '自定义水下机器人', device_class: 'UUV',
    actions: ['status.query', 'inspection.start', 'safety.stop'], roles: ['OBSERVER'],
    parameters: [
      { key: 'max_depth_m', label: '最大深度', type: 'number', required: true },
      { key: 'vendor_bus', label: '厂商总线', type: 'enum', required: false, options: ['CAN', 'ETHERNET'] },
    ],
  });
  assert.equal(type.parameters.some((parameter) => parameter.key === 'max_depth_m' && parameter.required), true);
  assert.equal(type.parameters.some((parameter) => parameter.key === 'local_safety'), true);
  assert.throws(() => service.createDeviceType('demo', {
    type_id: 'custom.bad_secret', label: '不安全类型', device_class: 'ROBOT', actions: ['status.query'], roles: ['OBSERVER'],
    parameters: [{ key: 'api_token', label: '令牌', type: 'string', required: true }],
  }), (error) => error.code === 'INVALID_PARAMETER_DEFINITION');
});

test('Profile generation is deterministic and never implies trust from a digest', async (t) => {
  const { service } = await setup(t);
  const first = service.createOnboarding('demo', baseInput());
  assert.equal(first.profile_digest, profileDigest(first.profile));
  assert.equal(first.profile.security.trust_state, 'SIMULATED_UNTRUSTED');
  assert.equal(first.profile.security.profile_signature, 'UNSIGNED_SIMULATION');
  assert.equal(first.live_device_authorized, false);
  assert.throws(() => service.createOnboarding('demo', baseInput()), (error) => error.code === 'DEVICE_ONBOARDING_EXISTS');
});

test('offline self-check can pass locally while online authorization remains ungranted', async (t) => {
  const { service } = await setup(t);
  const session = service.createOnboarding('demo', baseInput('sim-offline-test-01'));
  const checked = service.selfCheckOnboarding('demo', session.session_id, { mode: 'offline', fault: 'NONE' });
  assert.equal(checked.state, 'SELF_CHECK_PASSED');
  assert.equal(checked.checks.find((check) => check.code === 'PLATFORM_POLICY').status, 'WARN');
  assert.equal(checked.checks.find((check) => check.code === 'TRUST_ANCHOR').status, 'WARN');
  assert.equal(checked.live_device_authorized, false);
});

test('failed safety self-check blocks connectivity before device registration', async (t) => {
  const { service } = await setup(t);
  const session = service.createOnboarding('demo', baseInput('sim-failed-test-01'));
  const checked = service.selfCheckOnboarding('demo', session.session_id, { mode: 'online', fault: 'LOCAL_SAFETY' });
  assert.equal(checked.state, 'SELF_CHECK_FAILED');
  await assert.rejects(service.connectOnboarding('demo', session.session_id), (error) => error.code === 'ONBOARDING_STAGE_REQUIRED');
  assert.equal(service.store.getDevice('demo', session.device_id), null);
});

test('full S1 onboarding creates a simulated device, role probe and terminal scene evidence', async (t) => {
  const { service } = await setup(t);
  const created = service.createOnboarding('demo', baseInput('sim-full-flow-01'));
  service.selfCheckOnboarding('demo', created.session_id, { mode: 'online', fault: 'NONE' });
  const connected = await service.connectOnboarding('demo', created.session_id);
  assert.equal(connected.connectivity.state, 'SIMULATED_CONNECTED');
  assert.equal(connected.connectivity.device_gate, 'TECH_IDENTIFIED');
  const verified = await service.scenarioCheckOnboarding('demo', created.session_id, { scene: 'S1', role: 'GROUND' });
  assert.equal(verified.state, 'SCENE_VERIFIED');
  assert.equal(verified.scene_evidence.probe_action, 'inspection.start');
  assert.equal(verified.scene_evidence.probe_state, 'SUCCEEDED');
  assert.equal(verified.scene_evidence.scene_task_count, 2);
  assert.equal(verified.scene_evidence.live_devices_connected, false);
  assert.equal(service.store.getDevice('demo', 'sim-full-flow-01').gate_state, 'OPERATION_READY');
  assert.ok(verified.scene_evidence.scene_task_ids.every((id) => service.store.getTask('demo', id).state === 'SUCCEEDED'));
});

test('S4 rejects a role outside the device Profile before simulated operation', async (t) => {
  const { service } = await setup(t);
  const created = service.createOnboarding('demo', baseInput('sim-role-test-01', 'ousif.robot-dog'));
  service.selfCheckOnboarding('demo', created.session_id, { mode: 'online', fault: 'NONE' });
  await service.connectOnboarding('demo', created.session_id);
  await assert.rejects(service.scenarioCheckOnboarding('demo', created.session_id, { scene: 'S4', role: 'COMMANDER' }), (error) => error.code === 'ROLE_NOT_IN_PROFILE');
  assert.equal(service.store.getDevice('demo', 'sim-role-test-01').gate_state, 'TECH_IDENTIFIED');
});

test('custom types and onboarding sessions are tenant isolated', async (t) => {
  const { service } = await setup(t);
  service.createDeviceType('demo', {
    type_id: 'custom.tenant_test', label: '租户设备', device_class: 'ROBOT', actions: ['status.query'], roles: ['OBSERVER'], parameters: [],
  });
  assert.equal(service.onboardingCatalog('other').device_types.some((type) => type.type_id === 'custom.tenant_test'), false);
  const session = service.createOnboarding('demo', baseInput('sim-tenant-test-01'));
  assert.throws(() => service.getOnboarding('other', session.session_id), (error) => error.code === 'ONBOARDING_NOT_FOUND');
});

test('JSON snapshot restores custom types and onboarding evidence', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-onboarding-'));
  const filename = path.join(directory, 'ousif.db');
  const stores = [];
  t.after(() => {
    for (const store of stores) if (!store.closed) store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const makeService = async (store) => {
    stores.push(store);
    const registry = new AdapterRegistry();
    registry.register(new SimulatorAdapter());
    await registry.initializeAll();
    return new ConnectorService(store, registry);
  };
  const firstStore = new Store(filename, { snapshot: true });
  const firstService = await makeService(firstStore);
  firstService.createDeviceType('demo', {
    type_id: 'custom.persisted_test', label: '持久化设备', device_class: 'ROBOT', actions: ['status.query'], roles: ['OBSERVER'], parameters: [],
  });
  const session = firstService.createOnboarding('demo', baseInput('sim-persisted-test-01', 'custom.persisted_test'));
  firstService.selfCheckOnboarding('demo', session.session_id, { mode: 'offline', fault: 'NONE' });
  firstStore.close();
  const restoredStore = new Store(filename, { snapshot: true });
  await makeService(restoredStore);
  assert.equal(restoredStore.getDeviceType('demo', 'custom.persisted_test').label, '持久化设备');
  assert.equal(restoredStore.getOnboarding('demo', session.session_id).state, 'SELF_CHECK_PASSED');
});
