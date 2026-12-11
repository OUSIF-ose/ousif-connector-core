export const manifest = {
  id: 'agibot-aimrt', name: '智元灵犀 X2 · RPC 导览与模拟指挥边界', vendor: 'AgiBot Lingxi X2',
  protocol: 'OUSIF low-frequency task / HTTP JSON RPC binding / optional ROS 2 state', version: '0.3.0-draft.0', status: 'simulation-ready', live: false,
  vendor_integration: 'pending-exact-rpc-path-method-sdk-version-and-on-robot-validation',
  capabilities: ['低频状态查询', '导览开始／暂停／继续／停止', '讲解调度', '按需 ROS 2 状态感知', '现场接管审计', '模拟场地探查', '语音与预设姿势联动'],
  actions: ['status.query', 'scene.inspect', 'guide.start', 'guide.pause', 'guide.resume', 'guide.stop', 'speech.play', 'pose.perform', 'inspection.start', 'safety.stop'],
  unsupported: ['高频摇杆', '关节控制', '速度／力矩控制', 'RPC 实时运动', '绕过本地急停', '未经审核的实机建图与动作编排', '无人值守'],
  interface_policy: { rpc: 'low-frequency-task-only', ros2: 'on-demand-state-and-events-only', hardware_estop: 'L1+R1+创建键；全身卸力瘫倒，须保护架和现场演练' },
  evidence: '用户提供的灵犀 X2 指南与智元导览方案＋模拟 RPC；未绑定实际 RPC 路径／方法、未连接机器人',
};

const FORBIDDEN_KEYS = new Set(['cmd_vel', 'velocity', 'linear', 'angular', 'linear_x_m_s', 'angular_z_rad_s', 'joint', 'joints', 'torque', 'motor_command']);
const assertBusinessPayload = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError('X2 arguments must be an object');
  const visit = (object) => {
    for (const [key, nested] of Object.entries(object)) {
      if (FORBIDDEN_KEYS.has(key.toLowerCase())) throw new RangeError(`X2 business RPC rejects motion field: ${key}`);
      if (nested && typeof nested === 'object') visit(nested);
    }
  };
  visit(value);
};

export class AgiBotAimrtAdapter {
  constructor() { this.manifest = manifest; this.connected = false; }
  async initialize() {}
  async connect() { if (process.env.OUSIF_ALLOW_LIVE === 'true') throw new Error('Live X2 transport requires reviewed RPC paths, methods and on-robot acceptance'); this.connected = true; }
  async disconnect() { this.connected = false; }
  async healthCheck() { return { status: 'simulation', live: false, control_mode: 'low-frequency-remote-guide-and-simulated-cues', connected: this.connected }; }
  supports(action) { return manifest.actions.includes(action); }
  supportsTeleop() { return false; }

  buildRemoteGuideRequest({ action, transaction_id, payload = {} }) {
    if (!this.supports(action)) throw new RangeError('X2 adapter does not declare this action');
    assertBusinessPayload(payload);
    if (action === 'guide.start' && !payload.route && !payload.point_id) throw new RangeError('guide.start requires a preconfigured route or point_id');
    if (action === 'speech.play') {
      if (!payload.content_id && !payload.text) throw new RangeError('speech.play requires content_id or reviewed text');
      if (payload.text && (typeof payload.text !== 'string' || payload.text.length > 500)) throw new RangeError('speech text must be a string of at most 500 characters');
      if (payload.content_id && !/^[A-Za-z0-9_.:-]{1,128}$/.test(payload.content_id)) throw new RangeError('speech content_id format is invalid');
    }
    if (action === 'pose.perform' && (!/^[A-Za-z0-9_.:-]{1,128}$/.test(payload.preset_id || '') || !payload.cue_id)) {
      throw new RangeError('pose.perform requires a reviewed preset_id and cue_id');
    }
    const request = {
      interface: 'ousif.x2.rpc.v1', rpc_id: transaction_id, action, arguments: payload,
      transport: 'HTTP_JSON_RPC_LOW_FREQUENCY', vendor_path: null, vendor_method: null, vendor_topic: null,
      live_valid: false, simulation: true,
      safety: action === 'safety.stop'
        ? '软件安全停止语义预览；不等于硬件急停。真实急停会导致全身卸力瘫倒，须由现场人员按官方流程执行'
        : '低频业务语义预览；现场遥控接管和本体安全策略优先，不包含关节、速度或力矩指令',
    };
    if (action === 'scene.inspect') {
      request.work_zone = {
        zone_id: `SIM-ZONE-${String(transaction_id).replaceAll('-', '').slice(0, 8).toUpperCase()}`,
        scene_id: payload.scene_id || 'circus-demo', shape: 'circle', center_m: { x: 0, y: 0 }, radius_m: 3,
        coordinate_frame: 'SIMULATION_LOCAL', source: 'SIMULATED_X2_SCENE_INSPECTION',
        verified_on_device: false, simulation: true,
      };
    }
    return request;
  }

  parseMessage({ message }) {
    if (message?.interface === 'ousif.x2.state.v1' && message?.observed_at && message?.state) {
      return {
        kind: 'state', cluster: 'C-02', name: 'x2.business.state', observed_at: message.observed_at,
        properties: {
          mode: message.state.mode ?? null, pose: message.state.pose ?? null,
          navigation: message.state.navigation ?? null, task: message.state.task ?? null,
          battery_percent: message.state.battery_percent ?? null, diagnostics: message.state.diagnostics ?? null,
        },
        source: message.source || 'RPC_OR_ROS2_ADAPTER', simulation: true,
        vendor_mapping_status: 'pending_official_interface_review',
      };
    }
    if (message?.interface !== 'ousif.robot.task.v1' || !message?.task_id || !message?.state) {
      return { kind: 'invalid', simulation: true, notice: '请使用 OUSIF 任务或 X2 状态边界消息；未登记的 ROS 2 Topic 或 RPC 方法不会自动映射' };
    }
    return {
      kind: 'task_progress', cluster: 'C-05', name: 'robot.task.state', task_id: message.task_id,
      state: message.state, progress: message.progress ?? null, diagnostics: message.diagnostics || null,
      simulation: true, vendor_mapping_status: 'pending_official_interface_review',
    };
  }

  encapsulateMessage(envelope) {
    const request = this.buildRemoteGuideRequest({ action: envelope.name, transaction_id: envelope.transaction_id, payload: envelope.payload });
    if (envelope.name === 'inspection.start') {
      return {
        interface: 'ousif.robot.task.v1', task_id: envelope.transaction_id,
        task: { type: envelope.name, arguments: envelope.payload },
        middleware: { runtime: 'ROS 2 / AimRT candidate', connected: false },
        vendor_topic: null, vendor_method: null, vendor_path: null, live_valid: false, simulation: true,
        safety: '本地急停、避障、联锁与运动控制保持在本体侧；本文件不生成关节或速度指令',
      };
    }
    return {
      ...request,
      task: { type: envelope.name, arguments: envelope.payload },
      middleware: { runtime: 'HTTP JSON RPC / optional ROS 2 AimRT state', connected: this.connected },
    };
  }

  async dispatch(envelope) {
    if (!this.supports(envelope.name)) throw new Error('X2 boundary does not declare this action');
    return { accepted: true, simulation: true, vendor_transaction_id: null, vendor_message: this.encapsulateMessage(envelope), notice: '已生成 X2 低频业务／模拟指挥预览；未调用 RPC、AimDK、ROS 2 或真实机器人。' };
  }
}
export const createAdapter = () => new AgiBotAimrtAdapter();
export default createAdapter();
