export const manifest = {
  id: 'agibot-d1-ultra', name: '智元 D1 Ultra · HighLevel 远遥与模拟表演边界', vendor: 'AgiBot D1 Ultra',
  protocol: 'OUSIF Teleop / vendor HighLevel SDK binding', version: '0.3.0', status: 'simulation-ready', live: false,
  vendor_integration: 'documented-interfaces-pending-on-robot-validation',
  capabilities: ['状态读取', '站立／趴下语义', '限速远遥', '心跳看门狗', 'SDK 控制权审计', '作业围栏语义', '马戏表演编排（仅模拟）'],
  actions: ['status.query', 'robot.stand', 'robot.lie', 'robot.stop', 'safety.stop', 'zone.set', 'performance.jump', 'performance.backflip', 'performance.forward', 'performance.backward', 'performance.circle'],
  unsupported: ['ROS 原生接口', '官方导航／建图', '自动回充', 'LowLevel 关节控制', '未经厂商审核的实机跳跃／后空翻', '无人值守'],
  teleop: { command_ttl_ms: 250, session_timeout_ms: 1200, heartbeat_hz: 20, max_linear_x_m_s: 1.0, max_angular_z_rad_s: 0.5, lateral_supported: false },
  performance_policy: { simulation_only: true, work_zone_required: true, vendor_method: null, hardware_estop_claim: false },
  evidence: '官方 SDK 头文件、手册 0.2.7 与用户提供的 D1 Ultra 指南；本适配器只生成模拟消息，不调用 SDK，未做实机验收',
};

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const PERFORMANCE_PRIMITIVES = {
  'performance.jump': 'jump', 'performance.backflip': 'backflip',
  'performance.forward': 'move_forward', 'performance.backward': 'move_backward', 'performance.circle': 'circle',
};

export class AgiBotD1UltraAdapter {
  constructor() { this.manifest = manifest; this.connected = false; this.activeZoneId = null; }
  async initialize() { this.connected = true; }
  async connect() { if (process.env.OUSIF_ALLOW_LIVE === 'true') throw new Error('The D1 adapter is simulated; a physical D1 reports through the read-only edge agent'); this.connected = true; }
  async disconnect() { this.connected = false; this.activeZoneId = null; }
  async healthCheck() { return { status: 'simulation', live: false, control_mode: 'HighLevel-boundary-only', connected: this.connected }; }
  supports(action) { return manifest.actions.includes(action); }
  supportsTeleop() { return true; }
  parseMessage({ message }) {
    if (message?.interface !== 'ousif.d1.state.v1' || !message?.state || !message?.observed_at) {
      return { kind: 'invalid', simulation: true, notice: 'D1 状态必须使用 ousif.d1.state.v1；未登记的 SDK 字段不会自动映射' };
    }
    return {
      kind: 'telemetry', cluster: 'C-02', name: 'd1.highlevel.state', observed_at: message.observed_at,
      properties: {
        rpy: message.state.rpy || null, quaternion: message.state.quaternion || null,
        imu: message.state.imu || null, joints: message.state.joints || null,
        sdk_control_active: message.state.sdk_control_active ?? null,
        battery_percent: message.state.battery_percent ?? null,
      },
      source_rate_hz: message.source === 'lowlevel' ? 500 : 50,
      simulation: true, vendor_mapping_status: 'pending_official_sdk_review',
    };
  }
  buildTeleopCommand(input) {
    const linear = input.linear_x_m_s;
    const angular = input.angular_z_rad_s;
    if (!finite(linear) || !finite(angular)) throw new RangeError('linear_x_m_s and angular_z_rad_s must be finite numbers');
    if (input.lateral_y_m_s) throw new RangeError('D1 Ultra lateral motion is not declared by this adapter');
    if (Math.abs(linear) > manifest.teleop.max_linear_x_m_s) throw new RangeError('D1 project linear speed limit exceeded');
    if (Math.abs(angular) > manifest.teleop.max_angular_z_rad_s) throw new RangeError('D1 project angular speed limit exceeded');
    return {
      interface: 'ousif.d1.teleop.v1', sequence: input.sequence,
      linear_x_m_s: linear, angular_z_rad_s: angular,
      ttl_ms: manifest.teleop.command_ttl_ms, heartbeat_hz: manifest.teleop.heartbeat_hz,
      sdk_binding: 'OFFICIAL_HIGHLEVEL_REVIEW_REQUIRED', vendor_method: null,
      simulation: true,
    };
  }
  buildPerformanceCommand(envelope) {
    const payload = envelope.payload || {};
    if (envelope.name === 'zone.set') {
      const zone = payload.work_zone;
      if (!zone?.zone_id || zone.shape !== 'circle' || !finite(zone.radius_m) || zone.radius_m <= 0 || zone.radius_m > 5 || zone.coordinate_frame !== 'SIMULATION_LOCAL' || zone.simulation !== true) {
        throw new RangeError('zone.set requires a bounded circular work zone in SIMULATION_LOCAL with simulation=true');
      }
      return {
        interface: 'ousif.d1.performance.v1', primitive: 'set_work_zone', transaction_id: envelope.transaction_id,
        work_zone: zone, vendor_method: null, live_valid: false, simulation: true,
        safety: '虚拟作业围栏仅用于模拟；实机围栏必须来自审核后的场地地图、现场测量和人工确认',
      };
    }
    const primitive = PERFORMANCE_PRIMITIVES[envelope.name];
    if (!primitive) return null;
    if (!this.activeZoneId) throw new RangeError('A simulated work zone must be set before performance commands');
    if (!payload.cue_id || typeof payload.cue_id !== 'string') throw new RangeError('A performance cue_id is required');
    return {
      interface: 'ousif.d1.performance.v1', primitive, transaction_id: envelope.transaction_id,
      cue_id: payload.cue_id, work_zone_id: this.activeZoneId,
      official_capability_status: 'PENDING_VENDOR_REVIEW', vendor_method: null, live_valid: false, simulation: true,
      safety: '跳跃、后空翻、前后移动和转圈均为模拟表演语义；未审核前不得据此控制实机',
    };
  }
  encapsulateMessage(envelope) {
    const performance = this.buildPerformanceCommand(envelope);
    if (performance) return performance;
    const primitives = {
      'robot.stand': 'stand', 'robot.lie': 'lie', 'robot.stop': 'zero_velocity',
      'safety.stop': 'stop_and_lie', 'status.query': 'read_state',
    };
    return {
      interface: 'ousif.d1.highlevel.v1', primitive: primitives[envelope.name] || null,
      transaction_id: envelope.transaction_id, sdk_binding: 'OFFICIAL_HIGHLEVEL_REVIEW_REQUIRED',
      vendor_method: null, live_valid: false, simulation: true,
      safety: envelope.name === 'safety.stop'
        ? '模拟停止并趴下；实机急停仍须按官方 L1+R1／APP 流程演练'
        : 'HighLevel 语义预览，不是官方 SDK 函数签名',
    };
  }
  async dispatch(envelope) {
    if (!this.supports(envelope.name)) throw new Error('D1 adapter does not declare this action');
    const vendorMessage = this.encapsulateMessage(envelope);
    if (envelope.name === 'zone.set') this.activeZoneId = vendorMessage.work_zone.zone_id;
    if (['robot.stop', 'safety.stop', 'robot.lie'].includes(envelope.name)) this.activeZoneId = null;
    return { accepted: true, simulation: true, vendor_transaction_id: null, vendor_message: vendorMessage, notice: '已生成 D1 模拟指令；未调用 SDK 或真实机器人，跳跃／后空翻不构成实机能力声明。' };
  }
}
export const createAdapter = () => new AgiBotD1UltraAdapter();
export default createAdapter();
