import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry } from '../src/adapters.js';
import { ConnectorService } from '../src/service.js';
import { Store } from '../src/store.js';

test('real vendor adapter declarations constrain simulated X2 and D1 authorization capabilities', async (t) => {
  const store = new Store(':memory:');
  const registry = new AdapterRegistry();
  await registry.loadExternal([
    fileURLToPath(new URL('../../ousif-adapter-robot/src/agibot-aimrt.js', import.meta.url)),
    fileURLToPath(new URL('../../ousif-adapter-robot/src/agibot-d1-ultra.js', import.meta.url)),
  ]);
  const service = new ConnectorService(store, registry);
  t.after(() => { service.close(); store.close(); });
  const x2 = service.issueAuthorization('demo', { device_id: 'sim-agibot-x2-01', operator_id: 'operator.x2', capabilities: ['scene.inspect', 'speech.play', 'pose.perform'] });
  assert.equal(x2.access_mode, 'SIMULATED_OFFLINE');
  assert.throws(() => service.issueAuthorization('demo', { device_id: 'sim-agibot-x2-01', operator_id: 'operator.x2', capabilities: ['zone.set'] }), (error) => error.code === 'ACTION_NOT_SUPPORTED');
  const d1 = service.issueAuthorization('demo', { device_id: 'sim-agibot-d1-ultra-01', operator_id: 'operator.d1', capabilities: ['zone.set', 'performance.jump', 'performance.backflip', 'performance.forward', 'performance.backward', 'performance.circle'] });
  assert.equal(d1.access_mode, 'SIMULATED_OFFLINE');
});
