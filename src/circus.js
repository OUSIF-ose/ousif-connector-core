import { newId, nowIso } from './contract.js';

const X2 = 'sim-agibot-x2-01';
const D1 = 'sim-agibot-d1-ultra-01';
const OWNER = 'circus-demo';
const CUES = [
  { action: 'performance.jump', name: '跳跃', slug: 'jump', pose: 'circus-jump-cue' },
  { action: 'performance.backflip', name: '后空翻', slug: 'backflip', pose: 'circus-backflip-cue' },
  { action: 'performance.forward', name: '向前', slug: 'forward', pose: 'circus-forward-cue' },
  { action: 'performance.backward', name: '向后', slug: 'backward', pose: 'circus-backward-cue' },
  { action: 'performance.circle', name: '绕着转圈', slug: 'circle', pose: 'circus-circle-cue' },
];

export async function runCircusScenario(service, tenant) {
  const connections = [];
  const tasks = [];
  const addTask = async (deviceId, action, payload) => {
    const lease = service.acquireLease(tenant, { device_id: deviceId, owner: OWNER, ttl_seconds: 120, scopes: [action] });
    const task = await service.dispatch(tenant, {
      device_id: deviceId, action, payload, issuer: OWNER, transaction_id: newId('circus'),
      lease_id: lease.lease_id, lease_generation: lease.generation,
    });
    tasks.push(task);
    return task;
  };
  try {
    for (const [deviceId, role, adapterId] of [[X2, 'COMMANDER', 'agibot-aimrt'], [D1, 'PERFORMER', 'agibot-d1-ultra']]) {
      const device = service.store.getDevice(tenant, deviceId);
      const adapter = service.registry.get(adapterId);
      if (!device?.simulation || adapter.manifest.live !== false || device.adapter_id !== adapterId) {
        throw new Error('Circus scenario requires the declared simulated X2 and D1 devices');
      }
      await adapter.connect();
      const health = await adapter.healthCheck();
      const connection = { device_id: deviceId, adapter_id: adapterId, role, state: 'SIMULATED_CONNECTED', connected_at: nowIso(), live: false };
      connections.push(connection);
      service.store.audit(tenant, 'SCENE_DEVICE_CONNECTED', deviceId, null, { scene: 'S4', role, adapter_id: adapterId, simulation: true, health });
    }

    const inspection = await addTask(X2, 'scene.inspect', { scene_id: 'S4-CIRCUS', survey_mode: 'SIMULATED_SITE_SURVEY' });
    const workZone = inspection.result?.acceptance?.vendor_message?.work_zone;
    if (!workZone?.zone_id || workZone.simulation !== true) throw new Error('X2 did not produce a simulated work zone');
    const zoneTask = await addTask(D1, 'zone.set', { work_zone: workZone, issued_by: X2 });
    const program = [
      { id: 'connect', title: '连接指挥者与表演者', detail: 'X2 与 D1 均建立模拟适配器连接', task_ids: [] },
      { id: 'inspect', title: 'X2 场地探查', detail: '形成仅用于演示的虚拟圆形作业区域', task_ids: [inspection.transaction_id] },
      { id: 'fence', title: '下发作业围栏', detail: `${workZone.zone_id} · 半径 ${workZone.radius_m} m · ${workZone.coordinate_frame}`, task_ids: [zoneTask.transaction_id] },
    ];
    const cues = [];
    for (let index = 0; index < CUES.length; index += 1) {
      const cue = CUES[index];
      const cueId = `CIRCUS-CUE-${String(index + 1).padStart(2, '0')}`;
      const speech = await addTask(X2, 'speech.play', {
        content_id: `circus-${cue.slug}`, text: `请执行${cue.name}`, cue_id: cueId,
        target_device_id: D1, related_action: cue.action,
      });
      const pose = await addTask(X2, 'pose.perform', { preset_id: cue.pose, cue_id: cueId, related_action: cue.action });
      const performance = await addTask(D1, cue.action, { cue_id: cueId, work_zone_id: workZone.zone_id });
      cues.push({
        cue_id: cueId, sequence: index + 1, name: cue.name, action: cue.action,
        speech_text: `请执行${cue.name}`, pose_id: cue.pose,
        speech_task_id: speech.transaction_id, pose_task_id: pose.transaction_id, performance_task_id: performance.transaction_id,
      });
      program.push({ id: cueId, title: `${index + 1}. ${cue.name}`, detail: `X2 语音＋${cue.pose}＋D1 ${cue.action}`, task_ids: [speech.transaction_id, pose.transaction_id, performance.transaction_id] });
    }
    const stopped = await addTask(D1, 'robot.stop', { reason: 'circus-complete', work_zone_id: workZone.zone_id });
    program.push({ id: 'stop', title: '停止与结束', detail: '生成 D1 零速度软件停止，不代表硬件急停', task_ids: [stopped.transaction_id] });
    service.store.audit(tenant, 'SCENE_CHOREOGRAPHY_ACCEPTED', D1, null, {
      scene: 'S4', name: '马戏表演', work_zone_id: workZone.zone_id, cue_count: cues.length,
      task_count: tasks.length, simulation: true, live_devices_connected: false,
    });
    return {
      scene: 'S4', name: '马戏表演', simulation: true, live_devices_connected: false,
      evidence_type: 'SIMULATED_CHOREOGRAPHY', connections, work_zone: workZone, cues, program, tasks,
      safety_notice: '场地探查、围栏、跳跃、后空翻、语音和姿势均为模拟编排；实机动作与 SDK 方法未审核、未验收。',
    };
  } catch (error) {
    for (const connection of connections) {
      const adapter = service.registry.get(connection.adapter_id);
      await adapter.disconnect();
      service.store.audit(tenant, 'SCENE_ABORTED_DISCONNECTED', connection.device_id, null, { scene: 'S4', simulation: true, reason: error.message });
    }
    throw error;
  }
}
