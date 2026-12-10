export const manifest = {
  id: 'meituan-delivery', name: '美团物流场景 · OUSIF 工作流边界演示', vendor: 'Meituan scenario',
  protocol: 'OUSIF Delivery Workflow / JSON', version: '0.1.0-draft.0', status: 'simulation-ready', live: false,
  vendor_integration: 'pending-official-api-documentation-and-authorization',
  capabilities: ['订单引用', '运输段状态', '交接事务', '异常改派'],
  actions: ['status.query', 'delivery.start'],
  unsupported: ['美团私有 API 调用', '真实无人机控制', '支付与结算', '自动开舱'],
  evidence: 'OUSIF 场景接口演示；不代表美团官方接口',
};

const allowedStates = new Set(['ORDER_ACCEPTED', 'SEGMENT_ASSIGNED', 'IN_TRANSIT', 'HANDOFF_PREPARED', 'HANDOFF_COMMITTED', 'DELIVERED', 'EXCEPTION']);

export class MeituanDeliveryAdapter {
  constructor() { this.manifest = manifest; }
  async initialize() {}
  async connect() {}
  async disconnect() {}
  async healthCheck() { return { status: 'simulation', live: false }; }
  supports(action) { return manifest.actions.includes(action); }
  parseMessage({ message }) {
    const state = message?.state;
    if (!message?.order_ref || !message?.segment_id || !allowedStates.has(state)) {
      return { kind: 'invalid', simulation: true, notice: 'OUSIF 配送工作流要求 order_ref、segment_id 和受支持的状态' };
    }
    return {
      kind: state.startsWith('HANDOFF') ? 'handoff' : 'delivery_progress', cluster: state.startsWith('HANDOFF') ? 'S2-02' : 'S2-01',
      name: 'delivery.workflow', order_ref: message.order_ref, segment_id: message.segment_id, state,
      handoff: message.handoff || null, occurred_at: message.occurred_at || null, simulation: true,
      boundary: '这是 OUSIF 北向工作流契约，不是美团私有 API 字段映射',
    };
  }
  encapsulateMessage(envelope) {
    return {
      interface: 'ousif.delivery.v1', order_ref: envelope.payload.order_ref || null,
      segment_id: envelope.payload.segment_id || null, action: envelope.name,
      transaction_id: envelope.transaction_id, vendor_message: null,
      integration_status: 'pending_vendor_binding', live_valid: false,
    };
  }
  async dispatch(envelope) {
    if (!this.supports(envelope.name)) throw new Error('Delivery workflow does not declare this action');
    return { accepted: true, simulation: true, vendor_transaction_id: null, vendor_message: this.encapsulateMessage(envelope), notice: '已创建 OUSIF 配送工作流演示；未调用任何美团系统。' };
  }
}
export const createAdapter = () => new MeituanDeliveryAdapter();
export default createAdapter();
