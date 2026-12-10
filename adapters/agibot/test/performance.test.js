import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter as createD1 } from '../src/agibot-d1-ultra.js';
import { createAdapter as createX2 } from '../src/agibot-aimrt.js';

async function simulatedZone(x2, d1) {
  const inspected = await x2.dispatch({ name: 'scene.inspect', transaction_id: 'circus-inspection', payload: { scene_id: 'TEST-CIRCUS' } });
  const zone = inspected.vendor_message.work_zone;
  await d1.dispatch({ name: 'zone.set', transaction_id: 'circus-zone', payload: { work_zone: zone } });
  return zone;
}

test('circus D1 supports five bounded semantic performances only after zone.set', async () => {
  const x2 = createX2();
  const d1 = createD1();
  const zone = await simulatedZone(x2, d1);
  const expected = new Map([
    ['performance.jump', 'jump'], ['performance.backflip', 'backflip'],
    ['performance.forward', 'move_forward'], ['performance.backward', 'move_backward'], ['performance.circle', 'circle'],
  ]);
  for (const [action, primitive] of expected) {
    const result = await d1.dispatch({ name: action, transaction_id: `task-${primitive}`, payload: { cue_id: `CUE-${primitive}` } });
    assert.equal(result.vendor_message.primitive, primitive);
    assert.equal(result.vendor_message.work_zone_id, zone.zone_id);
    assert.equal(result.vendor_message.official_capability_status, 'PENDING_VENDOR_REVIEW');
    assert.equal(result.vendor_message.vendor_method, null);
    assert.equal(result.vendor_message.live_valid, false);
  }
});

test('D1 rejects performance without a zone and rejects non-simulated geofences', async () => {
  const d1 = createD1();
  await assert.rejects(d1.dispatch({ name: 'performance.jump', transaction_id: 'no-zone', payload: { cue_id: 'NO-ZONE' } }), /work zone must be set/);
  await assert.rejects(d1.dispatch({ name: 'zone.set', transaction_id: 'bad-zone', payload: { work_zone: { zone_id: 'BAD', shape: 'circle', radius_m: 20, coordinate_frame: 'SIMULATION_LOCAL', simulation: true } } }), /bounded circular work zone/);
});

test('X2 scene inspection emits an explicit simulated work zone, never a live map claim', async () => {
  const result = await createX2().dispatch({ name: 'scene.inspect', transaction_id: 'inspect-1', payload: { scene_id: 'S4-CIRCUS' } });
  const zone = result.vendor_message.work_zone;
  assert.equal(zone.shape, 'circle');
  assert.equal(zone.radius_m, 3);
  assert.equal(zone.source, 'SIMULATED_X2_SCENE_INSPECTION');
  assert.equal(zone.verified_on_device, false);
  assert.equal(result.vendor_message.vendor_path, null);
  assert.equal(result.vendor_message.vendor_method, null);
});

test('X2 cue speech and preset poses are linked without joint or velocity control', async () => {
  const x2 = createX2();
  const speech = await x2.dispatch({ name: 'speech.play', transaction_id: 'speech-jump', payload: { content_id: 'circus-jump', text: '请执行跳跃', cue_id: 'CUE-01', related_action: 'performance.jump' } });
  const pose = await x2.dispatch({ name: 'pose.perform', transaction_id: 'pose-jump', payload: { preset_id: 'circus-jump-cue', cue_id: 'CUE-01', related_action: 'performance.jump' } });
  assert.equal(speech.vendor_message.arguments.cue_id, 'CUE-01');
  assert.equal(pose.vendor_message.arguments.preset_id, 'circus-jump-cue');
  assert.equal(pose.vendor_message.live_valid, false);
  await assert.rejects(x2.dispatch({ name: 'pose.perform', transaction_id: 'bad-pose', payload: { cue_id: 'CUE-02' } }), /requires a reviewed preset_id/);
  assert.throws(() => x2.buildRemoteGuideRequest({ action: 'pose.perform', transaction_id: 'unsafe-pose', payload: { preset_id: 'bad', cue_id: 'CUE-03', joints: [1] } }), /rejects motion field/);
});
