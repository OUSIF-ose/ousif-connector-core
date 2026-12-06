import { assertAction, assertDevice, assertTenant, digest, HttpError, newId, nowIso, parseTime } from './contract.js';

const MODES = new Set(['SIMULATED_OFFLINE', 'CONNECTOR_RELAY']);
const ROLES = new Set(['COMMANDER', 'PERFORMER', 'OBSERVER']);
const ROLE_ACTIONS = {
  COMMANDER: ['status.query', 'scene.inspect', 'zone.set', 'speech.play', 'pose.perform', 'robot.stop', 'safety.stop'],
  PERFORMER: ['status.query', 'performance.jump', 'performance.backflip', 'performance.forward', 'performance.backward', 'performance.circle', 'robot.stand', 'robot.lie', 'robot.stop', 'safety.stop'],
  OBSERVER: ['status.query'],
};
const REASONS = {
  AUTHORIZATION_REVOKED: '授权已撤销；本地签名不能推翻撤销状态',
  DEVICE_BINDING_MISMATCH: '设备与授权主体不匹配',
  PROFILE_DIGEST_MISMATCH: '设备 Profile 或适配器绑定已经变化，必须重新接入和授权',
  ACTION_NOT_AUTHORIZED: '动作不在授权白名单内',
  AUTHORIZATION_NOT_ACTIVE: '授权尚未生效',
  AUTHORIZATION_EXPIRED: '授权已过期',
  OFFLINE_REQUIRES_CONNECTOR_RELAY: '该设备未具备模拟 OUSIF 离线适配条件，必须由连接器转发',
  ONLINE_ANCHOR_MISMATCH: '最后在线锚点不匹配，不能延长离线窗口',
  OFFLINE_WINDOW_EXPIRED: '超过最大离线时长',
  CLOCK_SKEW_EXCEEDED: '设备时钟超过允许误差',
  REVOCATION_CACHE_EXPIRED: '撤销状态缓存过旧，必须恢复联网校验',
  REPLAY_DETECTED: '同一启动周期内的 nonce 已使用，拒绝重放',
  ROLE_ACTION_FORBIDDEN: '动作超出协同成员角色权限',
  DOMAIN_EXPIRED: '协同域已经过期',
  DOMAIN_AUDIENCE_MISMATCH: '授权受众不适用于此协同域',
  MEMBER_OPERATOR_MISMATCH: '操作员与协同成员授权主体不一致',
};
const text = (value, name, max = 128) => {
  const result = String(value || '').trim();
  if (!result || result.length > max || /[\u0000-\u001f]/.test(result)) throw new HttpError(400, 'INVALID_FIELD', `${name} 必须为 1–${max} 个有效字符`);
  return result;
};
const operator = (value) => {
  const result = text(value, 'operator_id');
  if (!/^[A-Za-z0-9_.:@-]{2,128}$/.test(result)) throw new HttpError(400, 'INVALID_OPERATOR', 'operator_id 只能包含字母、数字及 _.:@-');
  return result;
};
const boundedInteger = (value, name, fallback, min, max) => {
  const result = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(result) || result < min || result > max) throw new HttpError(400, 'INVALID_POLICY_LIMIT', `${name} 必须为 ${min}–${max} 的整数`);
  return result;
};
const actionList = (values, fallback = []) => {
  const list = values === undefined ? fallback : values;
  if (!Array.isArray(list) || !list.length || list.length > 64 || new Set(list).size !== list.length) throw new HttpError(400, 'INVALID_CAPABILITIES', '动作白名单必须是非空且不重复的数组');
  return list.map((action) => assertAction(action));
};
const eligibleOffline = (device, adapter) => device.simulation === true && adapter.manifest.live === false && ['ousif-simulator', 'agibot-aimrt', 'agibot-d1-ultra'].includes(device.adapter_id);
export const authorizationProfileDigest = (device) => digest({
  device_id: device.device_id, profile_id: device.profile_id, profile_version: device.profile_version,
  declared_profile_digest: device.profile_digest || null, adapter_id: device.adapter_id,
  capabilities: device.capabilities || [], gate_state: device.gate_state,
});

export class AuthorizationManager {
  constructor(store, registry, options = {}) {
    this.store = store;
    this.registry = registry;
    this.clock = options.clock || Date.now;
  }
  now() { return this.clock(); }
  get(tenant, id) {
    assertTenant(tenant);
    const record = this.store.getDomainRecord(tenant, 'authorizations', id);
    if (!record) throw new HttpError(404, 'AUTHORIZATION_NOT_FOUND', '授权不存在或不属于当前工作区');
    return record;
  }
  list(tenant) { assertTenant(tenant); return this.store.listDomainRecords(tenant, 'authorizations'); }
  issue(tenant, input) {
    assertTenant(tenant); assertDevice(input.device_id);
    const device = this.store.getDevice(tenant, input.device_id);
    if (!device) throw new HttpError(404, 'DEVICE_NOT_FOUND', '设备未注册');
    if (!device.simulation || device.gate_state !== 'OPERATION_READY') throw new HttpError(409, 'AUTHORIZATION_GATE_REQUIRED', '仅已通过模拟接入门禁的设备可申请演示授权');
    const adapter = this.registry.get(device.adapter_id);
    const offlineEligible = eligibleOffline(device, adapter);
    const mode = input.access_mode || (offlineEligible ? 'SIMULATED_OFFLINE' : 'CONNECTOR_RELAY');
    if (!MODES.has(mode)) throw new HttpError(400, 'INVALID_ACCESS_MODE', 'access_mode 仅支持 SIMULATED_OFFLINE 或 CONNECTOR_RELAY');
    if (mode === 'SIMULATED_OFFLINE' && !offlineEligible) throw new HttpError(409, 'OFFLINE_REQUIRES_CONNECTOR_RELAY', REASONS.OFFLINE_REQUIRES_CONNECTOR_RELAY);
    const capabilities = actionList(input.capabilities, ['status.query']);
    for (const action of capabilities) if (!adapter.supports(action)) throw new HttpError(409, 'ACTION_NOT_SUPPORTED', `适配器不支持 ${action}`);
    const timestamp = this.now();
    const notBefore = input.not_before === undefined ? timestamp : parseTime(input.not_before, 'not_before');
    const expiresAt = input.expires_at === undefined ? timestamp + 15 * 60_000 : parseTime(input.expires_at, 'expires_at');
    if (notBefore < timestamp - 1000 || expiresAt <= notBefore || expiresAt > timestamp + 24 * 60 * 60_000) throw new HttpError(400, 'INVALID_AUTHORIZATION_WINDOW', '授权有效期必须从当前时间开始，且最长 24 小时');
    const id = newId('auth');
    const record = {
      authorization_id: id, tenant_id: tenant, device_id: device.device_id,
      profile_digest: authorizationProfileDigest(device), profile_digest_algorithm: 'SHA-256',
      issuer: 'ousif-connector-simulator', subject: operator(input.operator_id),
      audience: text(input.audience || `ousif:${tenant}:coordination`, 'audience'),
      capabilities, scenes: Array.isArray(input.scenes) ? input.scenes.map((item) => text(item, 'scene_id', 64)) : [],
      access_mode: mode, issued_at: new Date(timestamp).toISOString(), not_before: new Date(notBefore).toISOString(), expires_at: new Date(expiresAt).toISOString(),
      max_offline_seconds: boundedInteger(input.max_offline_seconds, 'max_offline_seconds', 120, 1, 3600),
      max_clock_skew_ms: boundedInteger(input.max_clock_skew_ms, 'max_clock_skew_ms', 250, 0, 30_000),
      revocation_cache_max_age_ms: boundedInteger(input.revocation_cache_max_age_ms, 'revocation_cache_max_age_ms', 10_000, 0, 60_000),
      last_online_at: new Date(timestamp).toISOString(), jti: newId('jti'), nonce_policy: 'UNIQUE_PER_DEVICE_BOOT',
      boot_sequence: boundedInteger(input.boot_sequence, 'boot_sequence', 1, 1, Number.MAX_SAFE_INTEGER),
      status: 'ACTIVE', revoked_at: null, revocation_generation: 0,
      signature_state: 'SIMULATED_AUTHORIZATION', trust_state: 'SIMULATED_UNTRUSTED', profile_state: 'SIMULATED_PROFILE_READY',
      offline_eligible: offlineEligible, connector_required: !offlineEligible, simulation: true, live_device_authorized: false,
      reconnect_recheck_required: true,
    };
    this.store.saveDomainRecord(tenant, 'authorizations', id, record);
    this.store.audit(tenant, 'SIMULATED_AUTHORIZATION_ISSUED', id, null, { device_id: device.device_id, operator_id: record.subject, access_mode: mode, expires_at: record.expires_at, profile_digest: record.profile_digest, simulation: true });
    return record;
  }
  decision(record, allow, reason, extra = {}) {
    return {
      check_id: newId('authz_check'), authorization_id: record.authorization_id, device_id: record.device_id,
      operator_id: record.subject, checked_at: new Date(this.now()).toISOString(), allow, reason,
      message: allow ? '仅通过模拟策略判定，不是实机授权或正式 OUSIF 认证' : REASONS[reason],
      evidence_type: 'SIMULATED_POLICY_DECISION', signature_state: 'SIMULATED_AUTHORIZATION',
      requires_online_recheck: record.access_mode === 'SIMULATED_OFFLINE', simulation: true, ...extra,
    };
  }
  verify(tenant, id, input = {}, options = {}) {
    const record = this.get(tenant, id);
    assertDevice(input.device_id || record.device_id);
    const mode = input.mode || 'online';
    if (!['online', 'offline'].includes(mode)) throw new HttpError(400, 'INVALID_VERIFY_MODE', '验证模式仅支持 online 或 offline');
    if (input.operator_id !== undefined) operator(input.operator_id);
    const timestamp = options.at === undefined ? this.now() : options.at;
    const action = input.action === undefined ? null : assertAction(input.action);
    let reason = null;
    const details = { mode, action, audience: input.audience || null };
    if (record.status !== 'ACTIVE') reason = 'AUTHORIZATION_REVOKED';
    else if (input.device_id && input.device_id !== record.device_id) reason = 'DEVICE_BINDING_MISMATCH';
    else if (input.operator_id && input.operator_id !== record.subject) reason = 'MEMBER_OPERATOR_MISMATCH';
    else if (authorizationProfileDigest(this.store.getDevice(tenant, record.device_id) || {}) !== record.profile_digest) reason = 'PROFILE_DIGEST_MISMATCH';
    else if (action && !record.capabilities.includes(action)) reason = 'ACTION_NOT_AUTHORIZED';
    else if (input.audience && input.audience !== record.audience) reason = 'DOMAIN_AUDIENCE_MISMATCH';
    else if (timestamp < parseTime(record.not_before)) reason = 'AUTHORIZATION_NOT_ACTIVE';
    else if (timestamp >= parseTime(record.expires_at)) reason = 'AUTHORIZATION_EXPIRED';
    else if (mode === 'offline' && record.access_mode !== 'SIMULATED_OFFLINE') reason = 'OFFLINE_REQUIRES_CONNECTOR_RELAY';
    if (mode === 'offline' && !reason) {
      if (input.device_time === undefined || input.revocation_observed_at === undefined || input.nonce === undefined || input.boot_sequence === undefined) throw new HttpError(400, 'OFFLINE_PROOF_REQUIRED', '离线验证必须提供 device_time、revocation_observed_at、nonce 和 boot_sequence');
      const deviceTime = parseTime(input.device_time, 'device_time');
      const revocationTime = parseTime(input.revocation_observed_at, 'revocation_observed_at');
      const anchor = parseTime(record.last_online_at);
      const nonce = text(input.nonce, 'nonce');
      if (nonce.length < 8) throw new HttpError(400, 'INVALID_NONCE', 'nonce 至少 8 个字符');
      const bootSequence = boundedInteger(input.boot_sequence, 'boot_sequence', undefined, 1, Number.MAX_SAFE_INTEGER);
      details.clock_skew_ms = Math.abs(deviceTime - timestamp);
      details.revocation_cache_age_ms = Math.max(0, timestamp - revocationTime);
      details.offline_elapsed_seconds = Math.max(0, Math.floor((timestamp - anchor) / 1000));
      details.boot_sequence = bootSequence;
      details.receipt_id = digest({ jti: record.jti, boot_sequence: bootSequence, nonce });
      if (input.last_online_at !== undefined && parseTime(input.last_online_at, 'last_online_at') !== anchor) reason = 'ONLINE_ANCHOR_MISMATCH';
      else if (bootSequence !== record.boot_sequence || timestamp - anchor > record.max_offline_seconds * 1000) reason = 'OFFLINE_WINDOW_EXPIRED';
      else if (details.clock_skew_ms > record.max_clock_skew_ms) reason = 'CLOCK_SKEW_EXCEEDED';
      else if (revocationTime > timestamp + record.max_clock_skew_ms || timestamp - revocationTime > record.revocation_cache_max_age_ms) reason = 'REVOCATION_CACHE_EXPIRED';
      else if (this.store.getDomainRecord(tenant, 'offline_receipts_by_id', details.receipt_id)) reason = 'REPLAY_DETECTED';
      else if (!options.skipReplay && !this.store.claimOfflineReceipt(tenant, { ...details, authorization_id: id, device_id: record.device_id, nonce, action, mode, operator_id: record.subject })) reason = 'REPLAY_DETECTED';
    }
    if (mode === 'online' && !reason && input.reconnected === true) {
      record.last_online_at = new Date(timestamp).toISOString();
      record.reconnect_recheck_required = false;
      record.revocation_generation += 1;
      this.store.saveDomainRecord(tenant, 'authorizations', id, record);
      details.reconnected = true;
    }
    const decision = this.decision(record, !reason, reason, details);
    this.store.saveDomainRecord(tenant, 'authorization_checks', decision.check_id, decision);
    this.store.audit(tenant, decision.allow ? 'AUTHORIZATION_ALLOWED' : 'AUTHORIZATION_DENIED', id, null, { device_id: record.device_id, operator_id: record.subject, action, mode, reason, check_id: decision.check_id, simulation: true });
    return decision;
  }
  revoke(tenant, id, input = {}) {
    const record = this.get(tenant, id);
    const actor = operator(input.operator_id || record.subject);
    if (record.status === 'REVOKED') return { ...record, duplicate: true };
    const saved = this.store.saveDomainRecord(tenant, 'authorizations', id, { ...record, status: 'REVOKED', revoked_at: new Date(this.now()).toISOString(), revoked_by: actor, revocation_generation: record.revocation_generation + 1 });
    this.store.audit(tenant, 'AUTHORIZATION_REVOKED', id, null, { device_id: record.device_id, operator_id: actor, simulation: true });
    return saved;
  }
  createDomain(tenant, input) {
    assertTenant(tenant);
    if (!Array.isArray(input.members) || input.members.length < 2 || input.members.length > 16) throw new HttpError(400, 'INVALID_COORDINATION_MEMBERS', '协同域需要 2–16 台设备');
    const ids = new Set();
    const members = input.members.map((member) => {
      assertDevice(member.device_id);
      if (ids.has(member.device_id)) throw new HttpError(409, 'DUPLICATE_COORDINATION_MEMBER', '每台设备在协同域中只能出现一次');
      ids.add(member.device_id);
      if (!ROLES.has(member.role)) throw new HttpError(400, 'INVALID_COORDINATION_ROLE', '协同角色仅支持 COMMANDER、PERFORMER、OBSERVER');
      const auth = this.get(tenant, member.authorization_id);
      if (auth.device_id !== member.device_id) throw new HttpError(409, 'DEVICE_BINDING_MISMATCH', REASONS.DEVICE_BINDING_MISMATCH);
      return { device_id: member.device_id, role: member.role, authorization_id: auth.authorization_id, operator_id: auth.subject };
    });
    const timestamp = this.now();
    const expiresAt = input.expires_at === undefined ? timestamp + 15 * 60_000 : parseTime(input.expires_at, 'expires_at');
    if (expiresAt <= timestamp || expiresAt > timestamp + 24 * 60 * 60_000) throw new HttpError(400, 'INVALID_DOMAIN_WINDOW', '协同域有效期最长 24 小时');
    const zone = input.work_zone;
    if (!zone || typeof zone !== 'object' || Array.isArray(zone)) throw new HttpError(400, 'WORK_ZONE_REQUIRED', '协同域必须声明作业区域');
    const id = newId('domain');
    const domain = {
      domain_id: id, tenant_id: tenant, name: text(input.name, 'name'), scene_id: text(input.scene_id, 'scene_id', 64),
      audience: `ousif:${tenant}:coordination`, work_zone: { zone_id: text(zone.zone_id, 'zone_id', 128), coordinate_frame: zone.coordinate_frame || 'SIMULATION_LOCAL', geometry: zone.geometry || null, verified_on_device: false },
      members, offline_allowed: input.offline_allowed !== false, expires_at: new Date(expiresAt).toISOString(), state: 'ACTIVE',
      created_by: operator(input.operator_id), created_at: new Date(timestamp).toISOString(), simulation: true, live_devices_connected: false,
    };
    for (const member of members) {
      const check = this.verify(tenant, member.authorization_id, { device_id: member.device_id, operator_id: member.operator_id, mode: 'online', audience: domain.audience });
      if (!check.allow) throw new HttpError(409, check.reason, check.message);
    }
    this.store.saveDomainRecord(tenant, 'coordination_domains', id, domain);
    this.store.audit(tenant, 'COORDINATION_DOMAIN_CREATED', id, null, { scene_id: domain.scene_id, members: members.map(({ device_id, role, operator_id }) => ({ device_id, role, operator_id })), simulation: true });
    return domain;
  }
  getDomain(tenant, id) {
    assertTenant(tenant);
    const domain = this.store.getDomainRecord(tenant, 'coordination_domains', id);
    if (!domain) throw new HttpError(404, 'COORDINATION_DOMAIN_NOT_FOUND', '协同域不存在或不属于当前工作区');
    return domain;
  }
  listDomains(tenant) { assertTenant(tenant); return this.store.listDomainRecords(tenant, 'coordination_domains'); }
  executeDomain(tenant, id, input = {}) {
    const domain = this.getDomain(tenant, id);
    const mode = input.mode || 'offline';
    if (!['online', 'offline'].includes(mode)) throw new HttpError(400, 'INVALID_ACCESS_MODE', '协同模式仅支持 online 或 offline');
    if (mode === 'offline' && !domain.offline_allowed) throw new HttpError(409, 'OFFLINE_COORDINATION_DISABLED', '此协同域不允许离线新业务');
    if (!Array.isArray(input.receipts) || !input.receipts.length || input.receipts.length > 64) throw new HttpError(400, 'COORDINATION_RECEIPTS_REQUIRED', '必须提供所有协同成员的动作回执请求');
    const executionId = newId('coordination');
    const seen = new Set();
    const decisions = [];
    const fail = (reason, extra = {}) => this.decision({ authorization_id: null, device_id: null, subject: input.operator_id || null, access_mode: mode }, false, reason, { mode, ...extra });
    if (this.now() >= parseTime(domain.expires_at)) decisions.push(fail('DOMAIN_EXPIRED'));
    for (const receipt of input.receipts) {
      assertDevice(receipt.device_id);
      if (seen.has(receipt.device_id)) throw new HttpError(409, 'DUPLICATE_MEMBER_RECEIPT', '每个设备每次执行只能提交一个动作');
      seen.add(receipt.device_id);
      const member = domain.members.find((item) => item.device_id === receipt.device_id);
      if (!member) throw new HttpError(403, 'NOT_COORDINATION_MEMBER', '设备不属于此协同域');
      const action = assertAction(receipt.action);
      const check = this.verify(tenant, member.authorization_id, { ...receipt, operator_id: member.operator_id, mode, audience: domain.audience }, { skipReplay: true });
      decisions.push(check);
      if (check.allow && !ROLE_ACTIONS[member.role].includes(action)) decisions.push(this.decision(this.get(tenant, member.authorization_id), false, 'ROLE_ACTION_FORBIDDEN', { mode, action }));
    }
    for (const member of domain.members) if (!seen.has(member.device_id)) decisions.push(this.decision(this.get(tenant, member.authorization_id), false, 'DEVICE_BINDING_MISMATCH', { mode, missing_device_id: member.device_id }));
    if (!decisions.every((item) => item.allow)) {
      this.store.audit(tenant, 'COORDINATION_REJECTED', id, executionId, { decisions: decisions.map(({ check_id, device_id, reason }) => ({ check_id, device_id, reason })), simulation: true });
      return { execution_id: executionId, domain_id: id, state: 'REJECTED', executed: false, decisions, simulation: true, live_devices_connected: false };
    }
    if (mode === 'offline') {
      for (const decision of decisions) if (!this.store.claimOfflineReceipt(tenant, { receipt_id: decision.receipt_id, authorization_id: decision.authorization_id, device_id: decision.device_id, nonce: input.receipts.find((item) => item.device_id === decision.device_id).nonce, action: decision.action, mode, operator_id: decision.operator_id, execution_id: executionId })) {
        this.store.audit(tenant, 'COORDINATION_REJECTED', id, executionId, { reason: 'REPLAY_DETECTED', device_id: decision.device_id, simulation: true });
        return { execution_id: executionId, domain_id: id, state: 'REJECTED', executed: false, decisions: [this.decision(this.get(tenant, decision.authorization_id), false, 'REPLAY_DETECTED', { mode })], simulation: true };
      }
    }
    const execution = { execution_id: executionId, domain_id: id, state: 'SIMULATED_ACCEPTED', executed: true, mode, decisions, evidence_type: 'SIMULATED_COORDINATION', simulation: true, live_devices_connected: false, created_at: nowIso() };
    this.store.saveDomainRecord(tenant, 'coordination_executions', executionId, execution);
    this.store.audit(tenant, 'COORDINATION_ACCEPTED', id, executionId, { mode, members: decisions.map(({ device_id, operator_id, action }) => ({ device_id, operator_id, action })), evidence_type: execution.evidence_type, simulation: true });
    return execution;
  }
  planNorthbound(tenant, input) {
    assertTenant(tenant);
    const taskSystemId = text(input.task_system_id, 'task_system_id');
    const actor = operator(input.operator_id);
    const mode = input.access_mode || 'online';
    if (!['online', 'offline'].includes(mode)) throw new HttpError(400, 'INVALID_ACCESS_MODE', '北向任务模式仅支持 online 或 offline');
    const required = actionList(input.required_actions);
    const candidates = this.store.listDevices(tenant).filter((device) => {
      if (!device.simulation || device.gate_state !== 'OPERATION_READY') return false;
      const adapter = this.registry.get(device.adapter_id);
      return required.every((action) => adapter.supports(action));
    }).map((device) => {
      const adapter = this.registry.get(device.adapter_id);
      const offlineEligible = eligibleOffline(device, adapter);
      return { device_id: device.device_id, adapter_id: device.adapter_id, access_mode: offlineEligible ? 'SIMULATED_OFFLINE' : 'CONNECTOR_RELAY', offline_eligible: offlineEligible, profile_state: 'SIMULATED_PROFILE_READY', simulation: true };
    });
    const eligible = mode === 'online' ? candidates : candidates.filter((item) => item.offline_eligible);
    const plan = {
      plan_id: newId('plan'), tenant_id: tenant, task_system_id: taskSystemId, operator_id: actor,
      scene_id: text(input.scene_id, 'scene_id', 64), required_actions: required, access_mode: mode,
      candidates, eligible_device_ids: eligible.map((item) => item.device_id), state: eligible.length ? 'PLAN_READY' : 'NO_ELIGIBLE_DEVICE',
      authorization_required: true, execution_granted: false, evidence_type: 'SIMULATED_CAPABILITY_PLAN', simulation: true, created_at: new Date(this.now()).toISOString(),
    };
    this.store.saveDomainRecord(tenant, 'northbound_plans', plan.plan_id, plan);
    this.store.audit(tenant, 'NORTHBOUND_PLAN_CREATED', plan.plan_id, null, { task_system_id: taskSystemId, operator_id: actor, access_mode: mode, eligible_device_ids: plan.eligible_device_ids, simulation: true });
    return plan;
  }
  listModelAdapters(tenant) { assertTenant(tenant); return this.store.listDomainRecords(tenant, 'model_adapters'); }
  registerModelAdapter(tenant, input) {
    assertTenant(tenant);
    const vendor = text(input.vendor, 'vendor', 64);
    const modelId = text(input.model_id, 'model_id', 128);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(modelId)) throw new HttpError(400, 'INVALID_MODEL_ID', 'model_id 格式无效');
    const adapterId = `candidate.${vendor.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.${modelId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const existing = this.store.getDomainRecord(tenant, 'model_adapters', adapterId);
    const requestHash = digest({ vendor, modelId, protocol: input.protocol, version: input.version, capabilities: input.capabilities, actions: input.actions });
    if (existing) {
      if (existing.request_hash !== requestHash) throw new HttpError(409, 'MODEL_ADAPTER_EXISTS', '该型号已有不同的候选适配器，请修订映射后再提交');
      return { ...existing, duplicate: true };
    }
    const record = {
      adapter_id: adapterId, tenant_id: tenant, vendor, model_id: modelId,
      protocol: text(input.protocol, 'protocol', 128), version: text(input.version, 'version', 64),
      capabilities: Array.isArray(input.capabilities) ? input.capabilities.slice(0, 64).map((item) => text(item, 'capability', 128)) : [],
      actions: actionList(input.actions, ['status.query']), state: 'REVIEW_REQUIRED', request_hash: requestHash,
      connect_enabled: false, dispatch_enabled: false, registered_by: operator(input.operator_id),
      required_evidence: ['厂商协议版本与字段映射', '实机安全边界和急停验证', '身份与密钥管理方案', '一致性测试与回归报告'],
      simulation: true, created_at: new Date(this.now()).toISOString(),
    };
    this.store.saveDomainRecord(tenant, 'model_adapters', adapterId, record);
    this.store.audit(tenant, 'MODEL_ADAPTER_REVIEW_REQUESTED', adapterId, null, { vendor, model_id: modelId, operator_id: record.registered_by, state: record.state, simulation: true });
    return record;
  }
}
