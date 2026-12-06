import { HttpError, assertTenant, newId, nowIso } from './contract.js';
import {
  BUILTIN_DEVICE_TYPES, ONBOARDING_DISCOVERY, PROFILE_VERSION, SCENE_CATALOG,
  buildDeviceProfile, customDeviceType, profileDigest, validateDeviceProfile, validateParameters,
} from './device-profile.js';

const GATE_FLOW = ['TECH_IDENTIFIED', 'CAPABILITY_VERIFIED', 'REGULATORY_READY', 'SCENE_AUTHORIZED', 'OPERATION_READY'];
const FAULTS = new Set(['NONE', 'PROFILE_READABLE', 'LOCAL_SAFETY', 'TIME_SYNC']);

export class OnboardingManager {
  constructor(service) {
    this.service = service;
    this.store = service.store;
    this.registry = service.registry;
  }

  type(tenant, id) {
    const custom = this.store.getDeviceType(tenant, id);
    const type = custom || BUILTIN_DEVICE_TYPES.find((item) => item.type_id === id);
    if (!type) throw new HttpError(404, 'DEVICE_TYPE_NOT_FOUND', `设备类型 ${id} 不存在`);
    return type;
  }

  catalog(tenant) {
    assertTenant(tenant);
    return {
      profile_version: PROFILE_VERSION,
      simulation_only: true,
      device_types: [...BUILTIN_DEVICE_TYPES, ...this.store.listDeviceTypes(tenant)],
      scenes: SCENE_CATALOG,
      discovery: ONBOARDING_DISCOVERY,
      gate_flow: GATE_FLOW,
      trust_notice: 'Profile 是设备声明，不是可信凭证；真实授权需独立身份、监管、场景和现场安全证据。',
    };
  }

  createDeviceType(tenant, input) {
    assertTenant(tenant);
    const type = customDeviceType(input);
    if (BUILTIN_DEVICE_TYPES.some((item) => item.type_id === type.type_id) || this.store.getDeviceType(tenant, type.type_id)) {
      throw new HttpError(409, 'DEVICE_TYPE_EXISTS', '该设备类型已存在');
    }
    const saved = this.store.saveDeviceType(tenant, type);
    this.store.audit(tenant, 'DEVICE_TYPE_REGISTERED', type.type_id, null, { custom: true, simulation_only: true, parameter_count: type.parameters.length });
    return saved;
  }

  getSession(tenant, id) {
    assertTenant(tenant);
    const session = this.store.getOnboarding(tenant, id);
    if (!session) throw new HttpError(404, 'ONBOARDING_NOT_FOUND', '接入会话不存在');
    return session;
  }

  listSessions(tenant) {
    assertTenant(tenant);
    return this.store.listOnboarding(tenant);
  }

  createSession(tenant, input) {
    assertTenant(tenant);
    const type = this.type(tenant, input.device_type);
    const profile = buildDeviceProfile(type, input);
    validateDeviceProfile(profile);
    if (this.store.getDevice(tenant, input.device_id)) throw new HttpError(409, 'DEVICE_ALREADY_REGISTERED', '设备 ID 已注册，请使用新的实例标识');
    if (this.store.listOnboarding(tenant).some((item) => item.device_id === input.device_id)) throw new HttpError(409, 'DEVICE_ONBOARDING_EXISTS', '该设备已有接入会话，请继续原会话或使用新的实例标识');
    const timestamp = nowIso();
    const session = {
      session_id: newId('onboarding'), tenant_id: tenant, state: 'PROFILE_DECLARED',
      device_type: type.type_id, device_id: profile.device.device_id, name: profile.device.name,
      profile, profile_digest: profileDigest(profile), parameters: profile.interfaces,
      simulation: true, live_device_authorized: false,
      checks: [], self_check: null, connectivity: null, scene_evidence: null,
      created_at: timestamp, updated_at: timestamp,
    };
    this.store.saveOnboarding(tenant, session);
    this.store.audit(tenant, 'ONBOARDING_PROFILE_DECLARED', session.session_id, null, {
      device_id: session.device_id, device_type: type.type_id, profile_digest: session.profile_digest, simulation: true,
    });
    return this.getSession(tenant, session.session_id);
  }

  selfCheck(tenant, id, input = {}) {
    const session = this.getSession(tenant, id);
    const mode = input.mode || 'online';
    const fault = input.fault || 'NONE';
    if (!['online', 'offline'].includes(mode) || !FAULTS.has(fault)) throw new HttpError(400, 'INVALID_SELF_CHECK', '自检模式或故障注入项无效');
    const checks = [];
    const add = (code, status, detail) => checks.push({ code, status, detail, evidence_type: 'SIMULATED_SELF_CHECK', observed_at: nowIso() });
    try {
      validateDeviceProfile(session.profile);
      this.type(tenant, session.device_type);
      this.registry.get(session.profile.interfaces.adapter_id);
      add('PROFILE_SCHEMA', fault === 'PROFILE_READABLE' ? 'FAIL' : 'PASS', fault === 'PROFILE_READABLE' ? '故障注入：启动时无法读取 Profile' : '结构、版本、动作和适配器绑定通过模拟校验');
    } catch (error) {
      add('PROFILE_SCHEMA', 'FAIL', error.message);
    }
    const safetyPass = session.profile.safety.local_safety === true && fault !== 'LOCAL_SAFETY';
    add('LOCAL_SAFETY', safetyPass ? 'PASS' : 'FAIL', safetyPass ? '本地安全面和设备定义的最小风险状态已声明；不代表实机安全验收' : '本地安全面未就绪，禁止进入后续接入阶段');
    const timePass = fault !== 'TIME_SYNC';
    add('TIME_SYNC', timePass ? 'PASS' : 'FAIL', timePass ? `时钟来源：${session.profile.interfaces.clock_source}；模拟序号和启动周期可用` : '故障注入：时钟质量不满足命令有效期校验');
    add('CREDENTIAL_EXCLUSION', 'PASS', 'Profile 不包含口令、令牌或私钥字段');
    add('TRUST_ANCHOR', 'WARN', '当前未执行真实证书链或签名验证，可信状态保持 SIMULATED_UNTRUSTED');
    add('PLATFORM_POLICY', mode === 'online' ? 'PASS' : 'WARN', mode === 'online' ? '在线模拟策略已读取；不构成真实平台授权' : '离线模式仅允许缓存策略和本地安全动作，不取得任何新增权限');
    const passed = checks.every((check) => check.status !== 'FAIL');
    const existing = this.store.getDevice(tenant, session.device_id);
    if (existing) this.store.registerDevice(tenant, { ...existing, gate_state: 'SUSPENDED' });
    const next = {
      ...session, state: passed ? 'SELF_CHECK_PASSED' : 'SELF_CHECK_FAILED', checks,
      self_check: { status: passed ? 'PASS' : 'FAIL', mode, fault, boot_id: newId('boot'), evidence_type: 'SIMULATED_SELF_CHECK' },
      connectivity: null, scene_evidence: null, updated_at: nowIso(),
    };
    this.store.saveOnboarding(tenant, next);
    this.store.audit(tenant, passed ? 'ONBOARDING_SELF_CHECK_PASSED' : 'ONBOARDING_SELF_CHECK_FAILED', id, null, {
      device_id: session.device_id, mode, boot_id: next.self_check.boot_id, failed: checks.filter((check) => check.status === 'FAIL').map((check) => check.code), simulation: true,
    });
    return this.getSession(tenant, id);
  }

  async connectivity(tenant, id) {
    const session = this.getSession(tenant, id);
    if (session.self_check?.status !== 'PASS') throw new HttpError(409, 'ONBOARDING_STAGE_REQUIRED', '请先完成并通过启动自检');
    const adapter = this.registry.get(session.profile.interfaces.adapter_id);
    const started = performance.now();
    await adapter.connect();
    const health = await adapter.healthCheck();
    const rtt = Math.max(0, Math.round((performance.now() - started) * 100) / 100);
    if (adapter.manifest.live !== false || health?.simulation !== true || health.status !== 'healthy') {
      throw new HttpError(409, 'SIMULATED_CONNECTION_FAILED', '适配器未返回明确的模拟健康状态');
    }
    const device = this.store.registerDevice(tenant, {
      device_id: session.device_id, name: session.name, device_class: session.profile.device.device_type,
      profile_id: session.profile.profile_id, profile_version: session.profile.profile_version,
      profile_digest: session.profile_digest, adapter_id: session.profile.interfaces.adapter_id,
      capabilities: session.profile.capabilities.actions, simulation: true, gate_state: 'TECH_IDENTIFIED',
      health: 'ONLINE', data_level: session.profile.security.data_level,
      onboarding_session_id: id, unsupported: ['真实设备控制（当前会话仅模拟）'],
    });
    const next = {
      ...session, state: 'CONNECTIVITY_VERIFIED',
      connectivity: {
        state: 'SIMULATED_CONNECTED', adapter_id: adapter.manifest.id, rtt_ms: rtt,
        health, live: false, observed_at: nowIso(), device_gate: device.gate_state,
      },
      scene_evidence: null, updated_at: nowIso(),
    };
    this.store.saveOnboarding(tenant, next);
    this.store.audit(tenant, 'ONBOARDING_CONNECTIVITY_VERIFIED', id, null, {
      device_id: session.device_id, adapter_id: adapter.manifest.id, rtt_ms: rtt, simulation: true,
    });
    return this.getSession(tenant, id);
  }

  completeSimulation(task) {
    if (task?.simulation && task.state === 'ACCEPTED') {
      return this.service.reportResult(task.tenant_id, {
        transaction_id: task.transaction_id, state: 'SUCCEEDED', evidence_id: `onboarding_evidence_${task.transaction_id}`,
        result: { simulated_execution: true, notice: '接入联调终态由模拟器产生，不是实机证据。' },
      });
    }
    return task;
  }

  async scenarioCheck(tenant, id, input) {
    const session = this.getSession(tenant, id);
    if (session.state !== 'CONNECTIVITY_VERIFIED' || !session.connectivity) throw new HttpError(409, 'ONBOARDING_STAGE_REQUIRED', '请先完成模拟连通验证');
    const scene = SCENE_CATALOG.find((item) => item.id === input.scene);
    const role = scene?.roles.find((item) => item.id === input.role);
    if (!scene || !role) throw new HttpError(400, 'UNKNOWN_SCENE_ROLE', '场景或协同角色无效');
    const deviceType = session.profile.device.device_type;
    if ((!role.device_types.includes('*') && !role.device_types.includes(deviceType)) || !session.profile.collaboration.roles.includes(role.id)) {
      throw new HttpError(409, 'ROLE_NOT_IN_PROFILE', '该角色不在设备类型或 Profile 的协同声明中');
    }
    if (!session.profile.capabilities.actions.includes(role.probe_action)) throw new HttpError(409, 'ROLE_ACTION_NOT_DECLARED', `Profile 未声明 ${role.probe_action}`);
    const adapter = this.registry.get(session.profile.interfaces.adapter_id);
    if (!adapter.supports(role.probe_action)) throw new HttpError(409, 'ROLE_ACTION_NOT_SUPPORTED', `适配器不支持 ${role.probe_action}`);
    try {
      const participants = [];
      for (const deviceId of scene.participants) {
        const device = this.store.getDevice(tenant, deviceId);
        if (!device?.simulation) throw new HttpError(409, 'SCENE_PARTICIPANT_UNAVAILABLE', `场景参与者 ${deviceId} 不可用`);
        const participantAdapter = this.registry.get(device.adapter_id);
        await participantAdapter.connect();
        const health = await participantAdapter.healthCheck();
        participants.push({ device_id: deviceId, adapter_id: device.adapter_id, state: 'SIMULATED_CONNECTED', health });
      }
      this.store.registerDevice(tenant, { ...this.store.getDevice(tenant, session.device_id), gate_state: 'OPERATION_READY' });
      const owner = `onboarding-${id}`;
      let lease = null;
      if (!['status.query', 'safety.stop'].includes(role.probe_action)) {
        lease = this.service.acquireLease(tenant, { device_id: session.device_id, owner, ttl_seconds: 120, scopes: [role.probe_action] });
      }
      const acceptedProbe = await this.service.dispatch(tenant, {
        device_id: session.device_id, action: role.probe_action,
        payload: { scene_id: scene.id, role: role.id, onboarding_session_id: id },
        issuer: owner, transaction_id: newId('onboarding'),
        lease_id: lease?.lease_id, lease_generation: lease?.generation,
      });
      const probe = this.completeSimulation(acceptedProbe);
      const sceneRun = await this.service.runScenario(tenant, scene.id);
      const sceneTasks = sceneRun.tasks.map((task) => this.completeSimulation(task));
      const next = {
        ...session, state: 'SCENE_VERIFIED',
        scene_evidence: {
          scene: scene.id, scene_name: scene.name, role: role.id, probe_action: role.probe_action,
          probe_task_id: probe.transaction_id, probe_state: probe.state, participants,
          scene_task_ids: sceneTasks.map((task) => task.transaction_id), scene_task_count: sceneTasks.length,
          evidence_type: 'SIMULATED_SCENE_DEBUG', live_devices_connected: false, observed_at: nowIso(),
        },
        updated_at: nowIso(),
      };
      this.store.saveOnboarding(tenant, next);
      this.store.audit(tenant, 'ONBOARDING_SCENE_VERIFIED', id, probe.transaction_id, {
        device_id: session.device_id, scene: scene.id, role: role.id, scene_task_count: sceneTasks.length, simulation: true,
      });
      return this.getSession(tenant, id);
    } catch (error) {
      const device = this.store.getDevice(tenant, session.device_id);
      if (device) this.store.registerDevice(tenant, { ...device, gate_state: 'SUSPENDED' });
      this.store.saveOnboarding(tenant, { ...session, state: 'SCENE_FAILED', scene_evidence: { error: error.message, evidence_type: 'SIMULATED_SCENE_DEBUG' }, updated_at: nowIso() });
      this.store.audit(tenant, 'ONBOARDING_SCENE_FAILED', id, null, { device_id: session.device_id, reason: error.message, simulation: true });
      throw error;
    }
  }
}
