import {
  assertAction, assertDevice, assertTenant, canonical, DATA_LEVELS, digest,
  HttpError, makeEnvelope, newId, nowIso, parseTime, TERMINAL_STATES, uuid,
} from './contract.js';
import { TeleopManager } from './teleop.js';
import { runCircusScenario } from './circus.js';
import { OnboardingManager } from './onboarding.js';
import { AuthorizationManager } from './authorization.js';
import { RiskRuntime } from './risk-runtime.js';
import { VERSION } from './version.js';

const CONTROL_ACTIONS = new Set(['patrol.start', 'inspection.start', 'scene.inspect', 'delivery.start', 'guide.start', 'guide.pause', 'guide.resume', 'guide.stop', 'speech.play', 'pose.perform', 'zone.set', 'performance.jump', 'performance.backflip', 'performance.forward', 'performance.backward', 'performance.circle', 'robot.stand', 'robot.lie', 'robot.stop', 'safety.stop']);
const VALID_RESULT_STATES = new Set(['RUNNING', 'PAUSED', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'ABORTED', 'EXPIRED', 'UNKNOWN']);

const liveEnabled = () => process.env.OUSIF_ALLOW_LIVE === 'true';
const offlineAfterMs = () => Number(process.env.OUSIF_LIVE_OFFLINE_AFTER_MS || 15_000);
// A simulated device keeps its declared health. A physical device is online only while its edge agent reports.
const withCurrentHealth = (device) => {
  if (device?.simulation !== false) return device;
  const receivedAt = Date.parse(device.telemetry?.received_at ?? '');
  const age = Number.isFinite(receivedAt) ? Math.max(0, Date.now() - receivedAt) : null;
  return { ...device, health: age !== null && age <= offlineAfterMs() ? 'ONLINE' : 'OFFLINE', telemetry_age_ms: age };
};

export class ConnectorService {
  constructor(store, registry) {
    this.store = store;
    this.registry = registry;
    this.teleop = new TeleopManager(store, registry);
    this.onboarding = new OnboardingManager(this);
    this.authorization = new AuthorizationManager(store, registry);
    this.riskRuntime = new RiskRuntime(store);
  }
  issueAuthorization(tenant, input) { return this.authorization.issue(tenant, input); }
  listAuthorizations(tenant) { return this.authorization.list(tenant); }
  getAuthorization(tenant, id) { return this.authorization.get(tenant, id); }
  verifyAuthorization(tenant, id, input) { return this.authorization.verify(tenant, id, input); }
  revokeAuthorization(tenant, id, input) { return this.authorization.revoke(tenant, id, input); }
  createCoordinationDomain(tenant, input) { return this.authorization.createDomain(tenant, input); }
  listCoordinationDomains(tenant) { return this.authorization.listDomains(tenant); }
  executeCoordinationDomain(tenant, id, input) { return this.authorization.executeDomain(tenant, id, input); }
  planNorthbound(tenant, input) { return this.authorization.planNorthbound(tenant, input); }
  listModelAdapters(tenant) { return this.authorization.listModelAdapters(tenant); }
  registerModelAdapter(tenant, input) { return this.authorization.registerModelAdapter(tenant, input); }
  riskCatalog() { return this.riskRuntime.call('catalog'); }
  listRiskEvents(tenant) { assertTenant(tenant); return this.riskRuntime.call('listEvents', tenant); }
  createRiskEvent(tenant, input) { assertTenant(tenant); return this.riskRuntime.call('createEvent', tenant, input); }
  assessRiskEvent(tenant, id, input) { assertTenant(tenant); return this.riskRuntime.call('assess', tenant, id, input); }
  listMitigations(tenant) { assertTenant(tenant); return this.riskRuntime.call('listMitigations', tenant); }
  createMitigation(tenant, input) { assertTenant(tenant); return this.riskRuntime.call('createMitigation', tenant, input); }
  completeMitigation(tenant, id, input) { assertTenant(tenant); return this.riskRuntime.call('completeMitigation', tenant, id, input); }
  insuranceProviders() { return this.riskRuntime.call('providers'); }
  listPolicies(tenant) { assertTenant(tenant); return this.riskRuntime.call('listPolicies', tenant); }
  createPolicy(tenant, input) { assertTenant(tenant); return this.riskRuntime.call('createPolicy', tenant, input); }
  checkCoverage(tenant, input) { assertTenant(tenant); return this.riskRuntime.call('checkCoverage', tenant, input); }
  listClaims(tenant) { assertTenant(tenant); return this.riskRuntime.call('listClaims', tenant); }
  createClaim(tenant, input) { assertTenant(tenant); return this.riskRuntime.call('createClaim', tenant, input); }
  submitClaim(tenant, id, input) { assertTenant(tenant); return this.riskRuntime.call('submitClaim', tenant, id, input); }
  insuranceCall(method, ...args) { if (args[0]) assertTenant(args[0]); return this.riskRuntime.call(method, ...args); }
  createTeleopSession(tenant, input) { return this.teleop.create(tenant, input); }
  heartbeatTeleopSession(tenant, id, input) { return this.teleop.heartbeat(tenant, id, input); }
  dispatchTeleopAction(tenant, id, input) { return this.teleop.action(tenant, id, input); }
  stopTeleopSession(tenant, id, input) { return this.teleop.stop(tenant, id, input); }
  endTeleopSession(tenant, id) { return this.teleop.end(tenant, id); }
  onboardingCatalog(tenant) { return this.onboarding.catalog(tenant); }
  createDeviceType(tenant, input) { return this.onboarding.createDeviceType(tenant, input); }
  listOnboarding(tenant) { return this.onboarding.listSessions(tenant); }
  getOnboarding(tenant, id) { return this.onboarding.getSession(tenant, id); }
  createOnboarding(tenant, input) { return this.onboarding.createSession(tenant, input); }
  selfCheckOnboarding(tenant, id, input) { return this.onboarding.selfCheck(tenant, id, input); }
  connectOnboarding(tenant, id) { return this.onboarding.connectivity(tenant, id); }
  scenarioCheckOnboarding(tenant, id, input) { return this.onboarding.scenarioCheck(tenant, id, input); }
  close() { this.teleop.close(); }
  system(tenant = 'demo') {
    assertTenant(tenant);
    const devices = this.devices(tenant);
    const tasks = this.store.listTasks(tenant, 1000);
    return {
      name: 'OUSIF 连接器与保险中台初稿', version: VERSION, runtime: `Node.js ${process.versions.node} + ${this.store.storageMode === 'json-snapshot' ? 'in-memory SQL + JSON snapshot' : `SQLite ${this.store.journalMode}`}`,
      workspace: tenant, environment: process.env.NODE_ENV || 'development', simulation_only: !liveEnabled(),
      repository: 'https://github.com/OUSIF-ose', mirror: 'https://gitee.com/ousif',
      contract: { spec_version: '1.0', envelope: 'GEN-MSG-001', idempotency: 'GEN-MSG-002', lease: 'GEN-CTL-001' },
      metrics: {
        devices: devices.length, online: devices.filter((item) => item.health === 'ONLINE').length,
        simulations: devices.filter((item) => item.simulation).length,
        tasks: tasks.length, running: tasks.filter((item) => !TERMINAL_STATES.has(item.state) && item.state !== 'UNKNOWN').length,
        unknown: tasks.filter((item) => item.state === 'UNKNOWN').length,
      },
      boundaries: [liveEnabled() ? '真实设备只读接入：只接收状态，不发送任何指令' : '当前公开环境仅用于模拟联调', '厂商映射不等于实机兼容', '软件自检不等于正式认证', '本地安全面优先于平台指令'],
    };
  }
  devices(tenant) { assertTenant(tenant); return this.store.listDevices(tenant).map(withCurrentHealth); }
  adapters() { return this.registry.list(); }
  tasks(tenant) { assertTenant(tenant); return this.store.listTasks(tenant); }
  audit(tenant) { assertTenant(tenant); return this.store.listAudit(tenant); }
  register(tenant, input) {
    assertTenant(tenant); assertDevice(input.device_id);
    if (!input.profile_id || !input.adapter_id || !input.name) throw new HttpError(400, 'MISSING_DEVICE_FIELDS', '设备名称、profile_id 和 adapter_id 为必填项');
    if (!DATA_LEVELS.has(input.data_level || 'L1')) throw new HttpError(400, 'INVALID_DATA_LEVEL', '数据保护级别必须为 L0–L3');
    const physical = input.simulation === false;
    if (physical && !liveEnabled()) throw new HttpError(403, 'LIVE_DEVICE_DISABLED', '公开环境不允许注册真实设备');
    this.registry.get(input.adapter_id);
    if (input.profile_digest !== undefined && !/^[a-f0-9]{64}$/.test(input.profile_digest)) throw new HttpError(400, 'INVALID_PROFILE_DIGEST', 'profile_digest 必须是 SHA-256 的 64 位小写十六进制');
    if (!physical) return this.store.registerDevice(tenant, input);
    // The connector has no command path to a physical device, so the caller cannot declare it ready for operation.
    return withCurrentHealth(this.store.registerDevice(tenant, { ...input, gate_state: 'TECH_IDENTIFIED', health: 'OFFLINE', access: 'READ_ONLY' }));
  }
  // Refuses anything that would act on a physical device. Without this, the simulated adapters would confirm a command,
  // even a software stop, that never reached the device.
  requireSimulated(tenant, device, action, issuer, transactionId = null) {
    if (device.simulation !== false) return;
    this.store.audit(tenant, 'LIVE_COMMAND_REFUSED', device.device_id, transactionId, { action, issuer });
    throw new HttpError(409, 'LIVE_CONTROL_UNAVAILABLE', '该真实设备为只读接入，没有向它发送任何指令，软件停止也没有发送。需要停止时，请现场人员使用遥控器或急停。', { device_id: device.device_id, action });
  }
  reportTelemetry(tenant, input) {
    assertTenant(tenant); assertDevice(input.device_id);
    if (!input.message_id) throw new HttpError(400, 'MESSAGE_ID_REQUIRED', '遥测必须携带唯一 message_id');
    const device = this.store.getDevice(tenant, input.device_id);
    if (!device) throw new HttpError(404, 'DEVICE_NOT_FOUND', '设备未注册');
    parseTime(input.occurred_at || nowIso(), 'occurred_at');
    const payload = device.simulation === false ? { ...input.payload, simulation: false, received_at: nowIso() } : input.payload || {};
    return this.store.recordTelemetry(tenant, { ...input, occurred_at: input.occurred_at || nowIso(), sequence: input.sequence || 0, payload });
  }
  ingestVendor(tenant, adapterId, input) {
    assertTenant(tenant); assertDevice(input.device_id);
    const adapter = this.registry.get(adapterId);
    if (!adapter.parseMessage) throw new HttpError(400, 'INGEST_NOT_SUPPORTED', '该适配器未实现报文解析');
    // The vendor parsers label their output as simulated, which would be false evidence for a physical device.
    if (this.store.getDevice(tenant, input.device_id)?.simulation === false) throw new HttpError(400, 'INGEST_NOT_SUPPORTED', '真实设备请由边缘代理通过 /telemetry 上报');
    const parsed = adapter.parseMessage(input);
    if (['invalid', 'unsupported'].includes(parsed?.kind)) {
      this.store.audit(tenant, 'VENDOR_MESSAGE_REJECTED', input.device_id, input.transaction_id || null, { adapter_id: adapterId, kind: parsed.kind, notice: parsed.notice || 'unsupported message' });
      throw new HttpError(400, 'VENDOR_MESSAGE_UNSUPPORTED', parsed.notice || '厂商报文未通过适配器校验');
    }
    const result = this.reportTelemetry(tenant, {
      device_id: input.device_id, message_id: input.message_id || uuid(), sequence: input.sequence || 0,
      occurred_at: parsed.occurred_at || nowIso(), transaction_id: input.transaction_id,
      payload: { ...parsed, vendor: adapter.manifest.vendor, adapter_id: adapterId, simulation: true },
    });
    return { ...result, parsed };
  }
  acquireLease(tenant, input) {
    assertTenant(tenant); assertDevice(input.device_id);
    const device = this.store.getDevice(tenant, input.device_id);
    if (!device) throw new HttpError(404, 'DEVICE_NOT_FOUND', '设备未注册');
    const owner = String(input.owner || '').trim();
    if (!/^[A-Za-z0-9_.:@-]{2,128}$/.test(owner)) throw new HttpError(400, 'INVALID_OWNER', '租约 owner 格式无效');
    this.requireSimulated(tenant, device, 'lease.acquire', owner);
    const ttl = Math.min(Math.max(Number(input.ttl_seconds) || 60, 5), 300);
    const current = this.store.getLatestLease(tenant, input.device_id);
    const active = current?.state === 'ACTIVE' && parseTime(current.expires_at, 'expires_at') > Date.now();
    if (active && current.owner !== owner) throw new HttpError(409, 'LEASE_HELD_BY_OTHER', '设备已由其他控制主体持有有效租约', { lease: { lease_id: current.lease_id, owner: current.owner, generation: current.generation, expires_at: current.expires_at } });
    const lease = {
      tenant_id: tenant, device_id: input.device_id,
      lease_id: active ? current.lease_id : newId('lease'), owner,
      generation: active ? current.generation : (current?.generation || 0) + 1,
      expires_at: new Date(Date.now() + ttl * 1000).toISOString(),
      scopes: input.scopes || [...CONTROL_ACTIONS],
    };
    const saved = this.store.saveLease(lease);
    this.store.audit(tenant, active ? 'LEASE_RENEWED' : 'LEASE_ACQUIRED', input.device_id, null, { lease_id: saved.lease_id, generation: saved.generation, owner });
    return saved;
  }
  releaseLease(tenant, input) {
    assertTenant(tenant);
    if (!input.lease_id) throw new HttpError(400, 'LEASE_ID_REQUIRED', 'lease_id 为必填项');
    if (!this.store.releaseLease(tenant, input.lease_id, input.owner || null)) throw new HttpError(404, 'ACTIVE_LEASE_NOT_FOUND', '有效租约不存在或 owner 不匹配');
    this.store.audit(tenant, 'LEASE_RELEASED', input.device_id || 'unknown', null, { lease_id: input.lease_id, owner: input.owner });
    return { released: true };
  }
  async dispatch(tenant, input) {
    assertTenant(tenant); assertDevice(input.device_id); assertAction(input.action);
    const transactionId = input.transaction_id || uuid();
    const source = input.issuer || 'demo-operator';
    const request = {
      device_id: input.device_id, action: input.action, payload: input.payload || {},
      issuer: source, expires_at: input.expires_at || new Date(Date.now() + 60_000).toISOString(),
      lease_id: input.lease_id || null, lease_generation: input.lease_generation || 0,
    };
    const requestHash = digest({ ...request, expires_at: input.expires_at || null });
    const existing = this.store.findTask(tenant, source, transactionId, input.action);
    if (existing) {
      if (existing.request_hash !== requestHash) throw new HttpError(409, 'CONFLICTING_RETRY', '相同事务标识对应不同请求内容，已拒绝');
      return { ...existing, duplicate: true };
    }
    if (parseTime(request.expires_at, 'expires_at') <= Date.now()) throw new HttpError(410, 'COMMAND_EXPIRED', '指令已超过执行期限');
    const device = this.store.getDevice(tenant, input.device_id);
    if (!device) throw new HttpError(404, 'DEVICE_NOT_FOUND', '设备未注册');
    this.requireSimulated(tenant, device, input.action, source, transactionId);
    const adapter = this.registry.get(device.adapter_id);
    if (!adapter.supports(input.action)) throw new HttpError(400, 'ACTION_NOT_SUPPORTED', '设备定义或适配器未声明该动作', { action: input.action, adapter_id: device.adapter_id });
    if (device.gate_state !== 'OPERATION_READY' && input.action !== 'safety.stop' && input.action !== 'status.query') throw new HttpError(409, 'OPERATION_NOT_READY', `当前门禁状态为 ${device.gate_state}，不得下发该动作`);
    let lease = null;
    if (CONTROL_ACTIONS.has(input.action) && input.action !== 'safety.stop') {
      lease = this.store.getLease(tenant, input.device_id);
      if (!lease || parseTime(lease.expires_at, 'expires_at') <= Date.now()) throw new HttpError(409, 'VALID_LEASE_REQUIRED', '控制动作需要有效租约');
      if (request.lease_id !== lease.lease_id || Number(request.lease_generation) !== lease.generation) throw new HttpError(409, 'STALE_LEASE', '租约标识或代次不匹配', { current: { lease_id: lease.lease_id, generation: lease.generation } });
    }
    const envelope = makeEnvelope({
      name: input.action, transactionId, source: { id: source, tenant_id: tenant, kind: 'operator' },
      target: { id: input.device_id, tenant_id: tenant, kind: 'device' }, payload: request.payload,
      expiresAt: request.expires_at,
      authContext: { subject: source, lease_id: lease?.lease_id || null, lease_generation: lease?.generation || 0, scopes: lease?.scopes || ['safety.stop'] },
    });
    const accepted = await adapter.dispatch(envelope);
    if (!accepted?.accepted) throw new HttpError(502, 'ADAPTER_REJECTED', '适配器未受理指令', accepted);
    const task = this.store.createTask({
      tenant_id: tenant, transaction_id: transactionId, source, action: input.action,
      device_id: input.device_id, request_hash: requestHash, state: 'ACCEPTED', request,
      result: { acceptance: accepted, envelope, evidence_type: accepted.simulation ? 'SIMULATED_ACCEPTANCE' : 'VENDOR_ACCEPTANCE' },
      adapter_id: device.adapter_id, simulation: !!accepted.simulation, created_at: nowIso(),
    });
    this.store.audit(tenant, 'COMMAND_ACCEPTED', input.device_id, transactionId, { action: input.action, adapter_id: device.adapter_id, simulation: task.simulation, lease_generation: lease?.generation || 0 });
    return task;
  }
  reportResult(tenant, input) {
    assertTenant(tenant);
    if (!VALID_RESULT_STATES.has(input.state)) throw new HttpError(400, 'INVALID_TASK_STATE', '无效结果状态', { allowed: [...VALID_RESULT_STATES] });
    const task = this.store.getTask(tenant, input.transaction_id);
    if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', '任务不存在');
    if (TERMINAL_STATES.has(task.state)) {
      if (task.state === input.state && canonical(task.result?.final || null) === canonical(input.result || null)) return { ...task, duplicate: true };
      throw new HttpError(409, 'TASK_ALREADY_TERMINAL', '终态任务不得再次改变', { state: task.state });
    }
    const result = {
      ...(task.result || {}), final: input.result || null, error_code: input.error_code || null,
      evidence_id: input.evidence_id || newId('evidence'), evidence_type: task.simulation ? 'SIMULATED_RESULT' : 'VENDOR_RESULT',
      finished_at: nowIso(), state_before: task.state,
    };
    const updated = this.store.updateTask(tenant, input.transaction_id, input.state, result);
    this.store.audit(tenant, input.state === 'UNKNOWN' ? 'COMMAND_RESULT_UNKNOWN' : 'COMMAND_RESULT', task.device_id, input.transaction_id, { state: input.state, evidence_id: result.evidence_id, simulation: task.simulation });
    if (TERMINAL_STATES.has(input.state) && task.request?.lease_id) this.store.releaseLease(tenant, task.request.lease_id, task.source);
    return updated;
  }
  async runScenario(tenant, scene) {
    if (scene === 'S4') return runCircusScenario(this, tenant);
    const scenes = {
      S1: { name: '城市巡防：空中巡查＋地面核查', steps: [['sim-dji-m30-01', 'patrol.start', { zone: 'demo-zone-a' }], ['sim-ugv-01', 'inspection.start', { zone: 'demo-zone-a' }]] },
      S2: { name: '物流配送：运输段＋交接记录', steps: [['sim-meituan-delivery-01', 'delivery.start', { order_ref: 'DEMO-ORDER-001' }], ['sim-ugv-01', 'delivery.start', { handoff_ref: 'DEMO-HANDOFF-001' }]] },
      S3: { name: '文旅服务：导览＋区域巡查', steps: [['sim-agibot-x2-01', 'guide.start', { route: 'demo-guide' }], ['sim-ugv-01', 'inspection.start', { zone: 'demo-mall' }]] },
    };
    const selected = scenes[scene];
    if (!selected) throw new HttpError(400, 'UNKNOWN_SCENE', '场景必须为 S1、S2、S3 或 S4');
    const tasks = [];
    for (const [deviceId, action, payload] of selected.steps) {
      const lease = this.acquireLease(tenant, { device_id: deviceId, owner: 'scenario-demo', ttl_seconds: 120 });
      tasks.push(await this.dispatch(tenant, { device_id: deviceId, action, payload, issuer: 'scenario-demo', lease_id: lease.lease_id, lease_generation: lease.generation }));
    }
    return { scene, name: selected.name, simulation: true, tasks };
  }
}
