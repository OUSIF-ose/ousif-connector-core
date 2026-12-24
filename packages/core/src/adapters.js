import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ACTIONS, HttpError } from './contract.js';
import { VERSION } from './version.js';

export class SimulatorAdapter {
  constructor(manifest = {}) {
    this.manifest = {
      id: 'ousif-simulator', name: 'OUSIF 设备模拟器', vendor: 'OUSIF', protocol: 'HTTPS / JSON',
      version: VERSION, status: 'simulation', live: false,
      capabilities: ['遥测', '两阶段回执', '控制租约', '异常注入'],
      actions: [...ACTIONS],
      ...manifest,
    };
    this.connected = false;
  }
  async initialize() { this.connected = true; }
  async connect() { this.connected = true; }
  async disconnect() { this.connected = false; }
  async healthCheck() { return { status: this.connected ? 'healthy' : 'disconnected', simulation: true }; }
  supports(action) { return this.manifest.actions.includes(action); }
  async dispatch(envelope) {
    if (!this.supports(envelope.name)) throw new HttpError(400, 'ACTION_NOT_SUPPORTED', `适配器不支持 ${envelope.name}`);
    return {
      accepted: true, simulation: true, vendor_transaction_id: `sim_${envelope.transaction_id}`,
      vendor_message: { method: envelope.name, data: envelope.payload, simulated: true },
      notice: '仅模拟受理；物理执行结果由后续结果消息独立确认。',
    };
  }
  parseMessage(input) {
    return { kind: 'telemetry', device_id: input.device_id, payload: input.message?.data || input.message || {}, simulation: true };
  }
}

// For physical devices of any vendor that have no adapter of their own: an edge agent reports their state through
// /telemetry. It declares no action and never answers a command, so connecting a new vendor needs no code in the connector.
export class EdgeReadOnlyAdapter {
  constructor() {
    this.manifest = {
      id: 'ousif-edge-readonly', name: '真机只读接入（通用）', vendor: '任何厂商', protocol: '边缘代理 → HTTPS / JSON',
      version: VERSION, status: 'read-only', live: true,
      capabilities: ['状态上报'], actions: [], unsupported: ['任何控制指令'],
    };
  }
  async healthCheck() { return { status: 'healthy', live: true }; }
  supports() { return false; }
  async dispatch(envelope) { throw new HttpError(400, 'ACTION_NOT_SUPPORTED', `只读接入不支持 ${envelope.name}`); }
}

export class AdapterRegistry {
  constructor() { this.adapters = new Map(); }
  register(adapter) {
    if (!adapter?.manifest?.id) throw new Error('Adapter manifest.id is required');
    this.adapters.set(adapter.manifest.id, adapter);
    return adapter;
  }
  get(id) {
    const adapter = this.adapters.get(id);
    if (!adapter) throw new HttpError(404, 'ADAPTER_NOT_FOUND', `适配器 ${id} 未安装或未启用`);
    return adapter;
  }
  list() { return [...this.adapters.values()].map((adapter) => adapter.manifest); }
  async initializeAll() {
    for (const adapter of this.adapters.values()) await adapter.initialize?.();
  }
  async loadExternal(paths = []) {
    for (const file of paths.filter(Boolean)) {
      const url = pathToFileURL(path.resolve(file)).href;
      const module = await import(url);
      const adapter = module.createAdapter ? await module.createAdapter() : module.default;
      if (!adapter) throw new Error(`No adapter exported by ${file}`);
      this.register(adapter);
    }
  }
}

export async function createDefaultRegistry() {
  const registry = new AdapterRegistry();
  registry.register(new SimulatorAdapter());
  if (process.env.OUSIF_ALLOW_LIVE === 'true') registry.register(new EdgeReadOnlyAdapter());
  const paths = (process.env.OUSIF_ADAPTER_PATHS || '').split(path.delimiter).map((item) => item.trim()).filter(Boolean);
  await registry.loadExternal(paths);
  await registry.initializeAll();
  return registry;
}
