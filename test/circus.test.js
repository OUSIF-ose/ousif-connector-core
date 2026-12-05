import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry } from '../src/adapters.js';
import { ConnectorService } from '../src/service.js';
import { Store } from '../src/store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
async function setup(t) {
  const store = new Store(':memory:');
  const registry = new AdapterRegistry();
  await registry.loadExternal([
    path.join(root, 'ousif-adapter-robot/src/index.js'),
    path.join(root, 'ousif-adapter-robot/src/agibot-d1-ultra.js'),
  ]);
  const service = new ConnectorService(store, registry);
  t.after(() => { service.close(); store.close(); });
  return { store, service };
}

test('S4 circus connects simulated X2 commander and D1 performer with an audited work zone', async (t) => {
  const { service, store } = await setup(t);
  const result = await service.runScenario('demo', 'S4');
  assert.equal(result.name, '马戏表演');
  assert.equal(result.simulation, true);
  assert.equal(result.live_devices_connected, false);
  assert.deepEqual(result.connections.map((item) => item.role), ['COMMANDER', 'PERFORMER']);
  assert.equal(result.connections[0].device_id, 'sim-agibot-x2-01');
  assert.equal(result.connections[1].device_id, 'sim-agibot-d1-ultra-01');
  assert.equal(result.work_zone.coordinate_frame, 'SIMULATION_LOCAL');
  assert.equal(result.work_zone.verified_on_device, false);
  assert.equal(result.tasks.length, 18);
  assert.equal(result.cues.length, 5);
  assert.ok(result.tasks.every((task) => task.simulation && task.state === 'ACCEPTED'));
  assert.equal(store.listAudit('demo').filter((item) => item.event_type === 'SCENE_DEVICE_CONNECTED').length, 2);
  assert.ok(store.listAudit('demo').some((item) => item.event_type === 'SCENE_CHOREOGRAPHY_ACCEPTED'));
});

test('every circus action has matching X2 speech and preset-pose cues before D1 performance', async (t) => {
  const { service } = await setup(t);
  const result = await service.runScenario('demo', 'S4');
  const byId = new Map(result.tasks.map((task) => [task.transaction_id, task]));
  const expected = ['performance.jump', 'performance.backflip', 'performance.forward', 'performance.backward', 'performance.circle'];
  assert.deepEqual(result.cues.map((cue) => cue.action), expected);
  for (const cue of result.cues) {
    const speech = byId.get(cue.speech_task_id);
    const pose = byId.get(cue.pose_task_id);
    const performance = byId.get(cue.performance_task_id);
    assert.equal(speech.device_id, 'sim-agibot-x2-01');
    assert.equal(pose.device_id, 'sim-agibot-x2-01');
    assert.equal(performance.device_id, 'sim-agibot-d1-ultra-01');
    assert.equal(speech.request.payload.cue_id, cue.cue_id);
    assert.equal(pose.request.payload.cue_id, cue.cue_id);
    assert.equal(performance.request.payload.cue_id, cue.cue_id);
    assert.equal(performance.result.acceptance.vendor_message.vendor_method, null);
    assert.equal(performance.result.acceptance.vendor_message.live_valid, false);
    const ids = result.tasks.map((task) => task.transaction_id);
    assert.ok(ids.indexOf(speech.transaction_id) < ids.indexOf(pose.transaction_id));
    assert.ok(ids.indexOf(pose.transaction_id) < ids.indexOf(performance.transaction_id));
  }
  assert.equal(result.tasks.at(-1).action, 'robot.stop');
});
