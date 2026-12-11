import crypto from 'node:crypto';

export const RISK_RULE = Object.freeze({ rule_id: 'OUSIF-DEMO-RISK', version: '1.0.0', purpose: 'SIMULATED_PRIORITIZATION_ONLY' });
export const INSURER = Object.freeze({ insurer_id: 'SIM-INSURER-01', name: '模拟保险审核方 / Simulated insurance reviewer', connection_mode: 'SIMULATED', live_connection: false, capabilities: ['COVERAGE_REVIEW', 'EVIDENCE_INTAKE'], automatic_underwriting: false, automatic_claim_decision: false });
const EVENT_TYPES = ['NEAR_MISS', 'GEOFENCE_VIOLATION', 'OFFLINE_AUTHORIZATION_DENIED', 'REPLAY_DETECTED', 'DEVICE_FAULT', 'MANUAL_OBSERVATION', 'EMERGENCY_STOP', 'CONNECTION_LOST', 'NORMAL_OPERATION'];
const OPERATOR_ROLES = ['OPERATOR', 'SAFETY_OFFICER', 'FLEET_MANAGER', 'MAINTAINER'];
const MITIGATION_TYPES = ['REVIEW_GEOFENCE', 'CHECK_DEVICE', 'REVOKE_AUTHORIZATION', 'RETRAIN_OPERATOR', 'RESTORE_CONNECTION', 'OTHER'];
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{1,127}$/;
const ISO = (value, field) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !/(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new RiskError(400, 'INVALID_TIME', `${field} 必须是带时区的 ISO 8601 时间 / ${field} must be an ISO 8601 timestamp with timezone`);
  return Date.parse(value);
};
const canonical = (value) => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : value && typeof value === 'object' ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value);
const digest = (value) => crypto.createHash('sha256').update(canonical(value)).digest('hex');
const id = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const text = (value, field, max = 128) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value)) throw new RiskError(400, 'INVALID_FIELD', `${field} 必须为 1–${max} 个有效字符 / ${field} must contain 1–${max} valid characters`);
  return value.trim();
};
const identifier = (value, field) => {
  const result = text(value, field);
  if (!ID.test(result)) throw new RiskError(400, 'INVALID_IDENTIFIER', `${field} 格式无效 / invalid ${field}`);
  return result;
};
const choice = (value, allowed, field) => {
  if (!allowed.includes(value)) throw new RiskError(400, 'INVALID_ENUM', `${field} 不在允许值内 / invalid ${field}`, { allowed });
  return value;
};
const unit = (value, field) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new RiskError(400, 'INVALID_RISK_FACTOR', `${field} 必须为 0–1 的有限数值 / ${field} must be a finite number between 0 and 1`);
  return value;
};
const severity = (value) => {
  if (!Number.isInteger(value) || value < 1 || value > 5) throw new RiskError(400, 'INVALID_SEVERITY', 'severity 必须为 1–5 的整数 / severity must be an integer between 1 and 5');
  return value;
};
const list = (value, field, map, min = 1) => {
  if (!Array.isArray(value) || value.length < min || value.length > 100 || new Set(value).size !== value.length) throw new RiskError(400, 'INVALID_LIST', `${field} 必须为非空、不重复且不超过 100 项的数组 / ${field} must be a non-empty unique array`);
  return value.map(map);
};
export class RiskError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}

export class RiskReductionService {
  constructor({ repository, deviceDirectory, clock = Date.now }) {
    if (!repository || !deviceDirectory) throw new Error('RiskReductionService requires repository and deviceDirectory');
    this.repository = repository;
    this.devices = deviceDirectory;
    this.clock = clock;
  }
  now() { return this.clock(); }
  get(collection, tenant, key, label) {
    const record = this.repository.get(tenant, collection, key);
    if (!record) throw new RiskError(404, `${label}_NOT_FOUND`, `${label} 不存在或不属于当前工作区 / ${label} was not found in this workspace`);
    return record;
  }
  list(tenant, collection) { return this.repository.list(tenant, collection); }
  save(tenant, collection, key, value, eventType, audit) {
    const saved = this.repository.save(tenant, collection, key, value);
    this.repository.audit(tenant, eventType, key, value.transaction_id || null, { ...audit, simulation: true });
    return saved;
  }
  catalog() {
    return {
      rule: RISK_RULE, event_types: EVENT_TYPES, operator_roles: OPERATOR_ROLES, mitigation_types: MITIGATION_TYPES,
      formula: 'round1(severity / 5 * 50 + exposure * 20 + vulnerability * 20 + uncertainty * 10)',
      bands: { LOW: [0, 25], MODERATE: [25, 50], HIGH: [50, 75], CRITICAL: [75, 100] },
      band_rule: 'lower-inclusive, upper-exclusive; 100 is CRITICAL',
      requires_human_review: true, automatic_device_control: false, automatic_underwriting: false, automatic_claim_decision: false, simulation: true,
    };
  }
  providers() { return [INSURER]; }
  createEvent(tenant, input) {
    const deviceId = identifier(input.device_id, 'device_id');
    if (!this.devices.get(tenant, deviceId)) throw new RiskError(404, 'DEVICE_NOT_FOUND', '风险事件必须绑定已登记设备 / risk event must reference a registered device');
    const operatorId = identifier(input.operator_id, 'operator_id');
    const occurredAt = ISO(input.occurred_at, 'occurred_at');
    const receivedAt = this.now();
    if (occurredAt > receivedAt + 60_000) throw new RiskError(400, 'EVENT_IN_FUTURE', '事件发生时间不得晚于接收时间 60 秒以上 / event time is too far in the future');
    const eventId = input.event_id === undefined ? id('risk_event') : identifier(input.event_id, 'event_id');
    const existing = this.repository.get(tenant, 'risk_events', eventId);
    const requestHash = digest({ deviceId, operatorId, occurredAt, eventType: input.event_type, operatorRole: input.operator_role, source: input.source || 'MANUAL', severity: input.severity, exposure: input.exposure, vulnerability: input.vulnerability, uncertainty: input.uncertainty, description: input.description, transactionId: input.transaction_id || null, sessionId: input.session_id || null, authorizationId: input.authorization_id || null, zone: input.zone || null, evidence: input.evidence || [] });
    if (existing) {
      if (existing.request_hash !== requestHash) throw new RiskError(409, 'CONFLICTING_EVENT', '同一事件 ID 不得对应不同内容 / event ID conflicts with an existing event');
      return { ...existing, duplicate: true };
    }
    const event = {
      event_id: eventId, tenant_id: tenant, event_type: choice(input.event_type, EVENT_TYPES, 'event_type'),
      occurred_at: new Date(occurredAt).toISOString(), received_at: new Date(receivedAt).toISOString(), device_id: deviceId,
      operator_id: operatorId, operator_role: choice(input.operator_role, OPERATOR_ROLES, 'operator_role'), source: choice(input.source || 'MANUAL', ['MANUAL', 'SIMULATOR', 'ADAPTER'], 'source'),
      severity: severity(input.severity), exposure: unit(input.exposure, 'exposure'), vulnerability: unit(input.vulnerability, 'vulnerability'), uncertainty: unit(input.uncertainty, 'uncertainty'),
      description: text(input.description, 'description', 2000), transaction_id: input.transaction_id ? identifier(input.transaction_id, 'transaction_id') : null,
      session_id: input.session_id ? identifier(input.session_id, 'session_id') : null, authorization_id: input.authorization_id ? identifier(input.authorization_id, 'authorization_id') : null,
      zone: input.zone && typeof input.zone === 'object' && !Array.isArray(input.zone) ? { zone_id: identifier(input.zone.zone_id, 'zone_id'), coordinate_frame: text(input.zone.coordinate_frame || 'SIMULATION_LOCAL', 'coordinate_frame', 64) } : null,
      evidence: Array.isArray(input.evidence) ? input.evidence.slice(0, 20).map((item) => ({ evidence_id: identifier(item.evidence_id, 'evidence_id'), evidence_type: text(item.evidence_type, 'evidence_type', 128), digest: item.digest ? text(item.digest, 'digest', 128) : null, source: text(item.source || 'SIMULATED_DECLARATION', 'evidence.source', 128) })) : [],
      request_hash: requestHash, assessment_id: null, evidence_type: 'SIMULATED_RISK_EVENT', simulation: true,
    };
    return this.save(tenant, 'risk_events', eventId, event, 'RISK_EVENT_RECORDED', { device_id: deviceId, operator_id: operatorId, event_type: event.event_type, evidence_type: event.evidence_type });
  }
  listEvents(tenant) { return this.list(tenant, 'risk_events'); }
  getEvent(tenant, eventId) { return this.get('risk_events', tenant, eventId, 'RISK_EVENT'); }
  assess(tenant, eventId, input = {}) {
    const event = this.getEvent(tenant, eventId);
    const operatorId = identifier(input.operator_id, 'operator_id');
    if (event.assessment_id) return { ...this.get('risk_assessments', tenant, event.assessment_id, 'RISK_ASSESSMENT'), duplicate: true };
    const factors = { severity: event.severity / 5, exposure: event.exposure, vulnerability: event.vulnerability, uncertainty: event.uncertainty };
    const score = Math.round((factors.severity * 50 + factors.exposure * 20 + factors.vulnerability * 20 + factors.uncertainty * 10) * 10) / 10;
    const band = score >= 75 ? 'CRITICAL' : score >= 50 ? 'HIGH' : score >= 25 ? 'MODERATE' : 'LOW';
    const assessment = {
      assessment_id: id('assessment'), tenant_id: tenant, event_id: eventId, device_id: event.device_id, operator_id: operatorId,
      rule_id: RISK_RULE.rule_id, rule_version: RISK_RULE.version, score, band, factors,
      recommended_action: band === 'CRITICAL' ? 'STOP_NEW_WORK_AND_REVIEW' : band === 'HIGH' ? 'MITIGATE_AND_REVIEW' : band === 'MODERATE' ? 'OPERATOR_REVIEW' : 'RECORD_AND_MONITOR',
      requires_human_review: true, automatic_device_control: false, actuarial_model: false,
      evidence_type: 'SIMULATED_RULE_ASSESSMENT', simulation: true, created_at: new Date(this.now()).toISOString(),
    };
    this.save(tenant, 'risk_assessments', assessment.assessment_id, assessment, 'RISK_ASSESSED', { event_id: eventId, device_id: event.device_id, operator_id: operatorId, rule_id: assessment.rule_id, rule_version: assessment.rule_version, score, band });
    this.save(tenant, 'risk_events', eventId, { ...event, assessment_id: assessment.assessment_id }, 'RISK_EVENT_ASSESSMENT_LINKED', { event_id: eventId, assessment_id: assessment.assessment_id });
    return assessment;
  }
  createMitigation(tenant, input) {
    const event = this.getEvent(tenant, input.event_id);
    if (!event.assessment_id) throw new RiskError(409, 'ASSESSMENT_REQUIRED', '创建减量措施前必须完成演示规则评估 / assess the event before creating mitigation');
    const actionId = id('mitigation');
    const dueAt = ISO(input.due_at, 'due_at');
    if (dueAt <= this.now() || dueAt > this.now() + 366 * 24 * 60 * 60_000) throw new RiskError(400, 'INVALID_DUE_DATE', '措施期限必须在未来一年内 / mitigation due date must be within the next year');
    const mitigation = {
      action_id: actionId, tenant_id: tenant, event_id: event.event_id, assessment_id: event.assessment_id, device_id: event.device_id,
      action_type: choice(input.action_type, MITIGATION_TYPES, 'action_type'), operator_id: identifier(input.operator_id, 'operator_id'), operator_role: choice(input.operator_role, OPERATOR_ROLES, 'operator_role'),
      state: 'OPEN', due_at: new Date(dueAt).toISOString(), completed_at: null, completed_by: null, result: null, evidence_id: null,
      evidence_type: 'SIMULATED_MITIGATION_TASK', simulation: true, created_at: new Date(this.now()).toISOString(),
    };
    return this.save(tenant, 'mitigations', actionId, mitigation, 'MITIGATION_CREATED', { event_id: event.event_id, device_id: event.device_id, operator_id: mitigation.operator_id, action_type: mitigation.action_type });
  }
  listMitigations(tenant) { return this.list(tenant, 'mitigations'); }
  completeMitigation(tenant, actionId, input) {
    const mitigation = this.get('mitigations', tenant, actionId, 'MITIGATION');
    if (mitigation.state === 'COMPLETED') return { ...mitigation, duplicate: true };
    const completed = { ...mitigation, state: 'COMPLETED', completed_at: new Date(this.now()).toISOString(), completed_by: identifier(input.completed_by, 'completed_by'), result: text(input.result, 'result', 2000), evidence_id: identifier(input.evidence_id, 'evidence_id'), evidence_type: 'SIMULATED_OPERATOR_COMPLETION' };
    return this.save(tenant, 'mitigations', actionId, completed, 'MITIGATION_COMPLETED', { event_id: mitigation.event_id, device_id: mitigation.device_id, assigned_operator_id: mitigation.operator_id, completed_by: completed.completed_by, evidence_id: completed.evidence_id });
  }
  createPolicy(tenant, input) {
    const insurerId = identifier(input.insurer_id, 'insurer_id');
    if (insurerId !== INSURER.insurer_id) throw new RiskError(400, 'UNKNOWN_SIMULATED_INSURER', '公开演示仅支持 SIM-INSURER-01 / only the simulated insurer is supported');
    const policyId = identifier(input.policy_id, 'policy_id');
    if (this.repository.get(tenant, 'policies', policyId)) throw new RiskError(409, 'POLICY_EXISTS', '保单 ID 已存在 / policy ID already exists');
    const from = ISO(input.effective_from, 'effective_from');
    const to = ISO(input.effective_to, 'effective_to');
    if (to <= from) throw new RiskError(400, 'INVALID_POLICY_WINDOW', '保单有效期无效 / invalid policy validity window');
    const deviceIds = list(input.device_ids, 'device_ids', (value) => identifier(value, 'device_id'));
    for (const deviceId of deviceIds) if (!this.devices.get(tenant, deviceId)) throw new RiskError(404, 'DEVICE_NOT_FOUND', `设备 ${deviceId} 未登记 / device ${deviceId} is not registered`);
    const policy = {
      policy_id: policyId, tenant_id: tenant, insurer_id: insurerId, product: text(input.product, 'product', 128), status: 'DRAFT',
      effective_from: new Date(from).toISOString(), effective_to: new Date(to).toISOString(),
      coverage: list(input.coverage, 'coverage', (value) => choice(value, EVENT_TYPES, 'coverage event type')),
      device_ids: deviceIds, terms_version: text(input.terms_version, 'terms_version', 64), jurisdiction: text(input.jurisdiction, 'jurisdiction', 128),
      document_ref: text(input.document_ref, 'document_ref', 512), verification_state: 'SIMULATED_UNVERIFIED',
      created_by: identifier(input.operator_id, 'operator_id'), simulation: true, live_insurer_connection: false, created_at: new Date(this.now()).toISOString(),
    };
    return this.save(tenant, 'policies', policyId, policy, 'SIMULATED_POLICY_REGISTERED', { insurer_id: insurerId, operator_id: policy.created_by, device_ids: deviceIds, verification_state: policy.verification_state });
  }
  listPolicies(tenant) { return this.list(tenant, 'policies'); }
  getPolicy(tenant, policyId) { return this.get('policies', tenant, policyId, 'POLICY'); }
  checkCoverage(tenant, input) {
    const policy = this.getPolicy(tenant, input.policy_id);
    const event = this.getEvent(tenant, input.event_id);
    const deviceId = identifier(input.device_id, 'device_id');
    const operatorId = identifier(input.operator_id, 'operator_id');
    if (deviceId !== event.device_id) throw new RiskError(409, 'EVENT_DEVICE_MISMATCH', '核对设备必须与事件设备一致 / coverage device must match the event device');
    const occurredAt = Date.parse(event.occurred_at);
    const reasons = [];
    if (occurredAt < Date.parse(policy.effective_from) || occurredAt >= Date.parse(policy.effective_to)) reasons.push('POLICY_NOT_ACTIVE');
    if (!policy.device_ids.includes(deviceId)) reasons.push('DEVICE_NOT_COVERED');
    if (!policy.coverage.includes(event.event_type)) reasons.push('EVENT_TYPE_NOT_COVERED');
    const eligible = reasons.length === 0;
    const check = {
      check_id: id('coverage'), tenant_id: tenant, policy_id: policy.policy_id, event_id: event.event_id, device_id: deviceId, operator_id: operatorId,
      eligible_for_review: eligible, state: eligible ? 'ELIGIBLE_FOR_REVIEW' : 'NOT_ELIGIBLE', reasons,
      coverage_determined: false, liability_determined: false, requires_insurer_review: true, policy_verification_state: policy.verification_state,
      evidence_type: 'SIMULATED_COVERAGE_PRECHECK', simulation: true, created_at: new Date(this.now()).toISOString(),
    };
    return this.save(tenant, 'coverage_checks', check.check_id, check, 'COVERAGE_PRECHECK', { policy_id: policy.policy_id, event_id: event.event_id, device_id: deviceId, operator_id: operatorId, eligible_for_review: eligible, reasons });
  }
  createClaim(tenant, input) {
    const policy = this.getPolicy(tenant, input.policy_id);
    const eventIds = list(input.event_ids, 'event_ids', (value) => identifier(value, 'event_id'));
    const events = eventIds.map((eventId) => this.getEvent(tenant, eventId));
    if (events.some((event) => !event.assessment_id)) throw new RiskError(409, 'ASSESSMENT_REQUIRED', '所有事件须先完成演示评估 / all events must be assessed first');
    const claimId = id('claim');
    const claim = {
      claim_id: claimId, tenant_id: tenant, policy_id: policy.policy_id, event_ids: eventIds,
      claimant_operator_id: identifier(input.claimant_operator_id, 'claimant_operator_id'), status: 'DRAFT',
      evidence_manifest_digest: digest(events.map((event) => ({ event_id: event.event_id, device_id: event.device_id, operator_id: event.operator_id, assessment_id: event.assessment_id, evidence: event.evidence }))),
      external_ref: null, insurer_decision: 'NOT_SUBMITTED', submission_receipt: null,
      live_insurer_connection: false, simulation: true, created_at: new Date(this.now()).toISOString(),
    };
    return this.save(tenant, 'claims', claimId, claim, 'CLAIM_DRAFT_CREATED', { policy_id: policy.policy_id, event_ids: eventIds, claimant_operator_id: claim.claimant_operator_id, evidence_manifest_digest: claim.evidence_manifest_digest });
  }
  listClaims(tenant) { return this.list(tenant, 'claims'); }
  submitClaim(tenant, claimId, input) {
    const claim = this.get('claims', tenant, claimId, 'CLAIM');
    if (claim.status === 'PENDING_INSURER_REVIEW') return { ...claim, duplicate: true };
    if (claim.status !== 'DRAFT') throw new RiskError(409, 'INVALID_CLAIM_STATE', '当前报案状态不得提交 / claim cannot be submitted in its current state');
    const operatorId = identifier(input.operator_id, 'operator_id');
    if (operatorId !== claim.claimant_operator_id) throw new RiskError(403, 'CLAIM_OPERATOR_MISMATCH', '提交操作员必须与报案材料创建人一致 / claimant operator mismatch');
    const events = claim.event_ids.map((eventId) => this.getEvent(tenant, eventId));
    if (events.some((event) => !event.assessment_id)) throw new RiskError(409, 'ASSESSMENT_REQUIRED', '事件尚未完成演示评估 / an event has not been assessed');
    for (const event of events) {
      const coverage = this.checkCoverage(tenant, { policy_id: claim.policy_id, event_id: event.event_id, device_id: event.device_id, operator_id: operatorId });
      if (!coverage.eligible_for_review) throw new RiskError(409, 'COVERAGE_REVIEW_NOT_ELIGIBLE', '事件不满足模拟人工审核的前置范围条件 / event is not eligible for simulated human review', { event_id: event.event_id, reasons: coverage.reasons });
    }
    const receipt = { receipt_id: id('insurer_receipt'), state: 'RECEIVED_SIMULATED', received_at: new Date(this.now()).toISOString(), provider_id: INSURER.insurer_id, simulation: true };
    const submitted = { ...claim, status: 'PENDING_INSURER_REVIEW', external_ref: receipt.receipt_id, insurer_decision: 'PENDING_HUMAN_REVIEW', submitted_by: operatorId, submission_receipt: receipt };
    return this.save(tenant, 'claims', claimId, submitted, 'CLAIM_SUBMITTED_SIMULATED', { policy_id: claim.policy_id, event_ids: claim.event_ids, operator_id: operatorId, external_ref: receipt.receipt_id, insurer_decision: submitted.insurer_decision, live_insurer_connection: false });
  }
}
