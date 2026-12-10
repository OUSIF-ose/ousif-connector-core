const clamp = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;

export const manifest = {
  id: 'dji-cloud', name: 'DJI Cloud API 只读映射演示', vendor: 'DJI', protocol: 'MQTT / Cloud API',
  version: '0.1.0-draft.0', status: 'simulation-ready', live: false,
  vendor_integration: 'pending-model-firmware-and-authorization',
  capabilities: ['拓扑发现', 'OSD 遥测', 'HMS 告警', '任务受理映射'],
  actions: ['status.query', 'patrol.start'],
  unsupported: ['实机连接', 'DRC', 'FTS', '起飞控制', '原生兼容认证'],
  evidence: '官方公开文档＋模拟样例；不包含实机验证',
};

export class DjiCloudAdapter {
  constructor() { this.manifest = manifest; this.connected = false; }
  async initialize() { this.connected = true; }
  async connect() { if (process.env.OUSIF_ALLOW_LIVE === 'true') throw new Error('Live DJI transport is not implemented'); this.connected = true; }
  async disconnect() { this.connected = false; }
  async healthCheck() { return { status: 'simulation', live: false }; }
  supports(action) { return manifest.actions.includes(action); }
  parseMessage({ topic, message }) {
    const data = message?.data || {};
    if (/^sys\/product\/[^/]+\/status$/.test(topic) && message.method === 'update_topo') {
      return { kind: 'topology', cluster: 'C-01', name: 'device.topology', online: data.online === 1 || data.status === 'online', devices: data.sub_devices || data.device_list || [], simulation: true };
    }
    if (/^thing\/product\/[^/]+\/osd$/.test(topic)) {
      const battery = data.battery || {};
      return {
        kind: 'telemetry', cluster: 'C-02', name: 'device.osd', simulation: true,
        position: { latitude: clamp(data.latitude), longitude: clamp(data.longitude), altitude_m: clamp(data.height ?? data.elevation), horizontal_datum: 'WGS84' },
        battery_percent: clamp(battery.capacity_percent ?? battery.batteries?.[0]?.capacity_percent),
        properties: { flight_mode: data.flight_mode ?? null, storage_percent: data.storage?.usage_percent ?? null, wind_speed: data.wind_speed ?? null },
        vendor_evidence: { topic, bid: message.bid || null, tid: message.tid || null },
      };
    }
    if (/^thing\/product\/[^/]+\/events$/.test(topic)) {
      return { kind: 'event', cluster: 'C-06', name: message.method || 'device.event', alarms: data.list || data.hms || [], simulation: true };
    }
    if (/^thing\/product\/[^/]+\/services_reply$/.test(topic)) {
      return { kind: 'command_acceptance', cluster: 'C-05', name: message.method || 'service.reply', accepted: data.result === 0, vendor_result: data.result, vendor_transaction_id: message.bid || message.tid || null, notice: '厂商服务回包不等于物理执行终态', simulation: true };
    }
    return { kind: 'unsupported', topic, simulation: true, notice: '未登记的 DJI Topic／方法不得自动透传为 OUSIF 能力' };
  }
  encapsulateMessage(envelope) {
    if (envelope.name === 'patrol.start') {
      return {
        topic: 'thing/product/{gateway_sn}/services', method: 'flighttask_prepare', bid: envelope.message_id, tid: envelope.transaction_id,
        mapping_preview: true, live_valid: false,
        data: { flight_id: envelope.payload.flight_id || null, file: envelope.payload.file || null, ready_conditions: envelope.payload.ready_conditions || null },
        validation_errors: ['真实任务必须提供经审核的 KMZ 文件、机场／机型／固件绑定及完整 ready_conditions；当前仅为映射预览'],
      };
    }
    return { method: 'status.query', mapping_preview: true, live_valid: false };
  }
  async dispatch(envelope) {
    if (!this.supports(envelope.name)) throw new Error('DJI adapter does not declare this action');
    return { accepted: true, simulation: true, vendor_transaction_id: `preview_${envelope.transaction_id}`, vendor_message: this.encapsulateMessage(envelope), notice: 'Cloud API 映射预览已受理；未连接真实 Broker 或设备。' };
  }
}
export const createAdapter = () => new DjiCloudAdapter();
export default createAdapter();
