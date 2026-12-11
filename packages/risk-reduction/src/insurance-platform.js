import crypto from 'node:crypto';
import { RiskError } from './index.js';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{1,127}$/;
const ROLES = ['INSURER', 'BROKER', 'OEM', 'COMPONENT_SUPPLIER', 'OPERATOR', 'MAINTAINER', 'INSPECTION', 'CERTIFICATION', 'FINANCER', 'PLATFORM', 'REGULATOR'];
const ASSET_CLASSES = ['UAV', 'UGV', 'ROBOT', 'ROBOT_DOG', 'USV', 'UUV', 'INFRA', 'OTHER'];
const COMPONENT_TYPES = ['FLIGHT_CONTROL', 'POWER_MOTOR', 'ESC', 'BATTERY', 'PROPELLER', 'STRUCTURE', 'NAVIGATION', 'COMMUNICATION', 'PAYLOAD', 'SENSOR', 'LANDING_ATTACHMENT', 'SOFTWARE_FIRMWARE', 'OTHER'];
const COLLECTIONS = ['insurance_organizations', 'insurance_models', 'insurance_assets', 'insurance_components', 'insurance_component_instances', 'insurance_installations', 'insurance_operators', 'insurance_credentials', 'insurance_observations', 'insurance_inspections', 'insurance_maintenance', 'insurance_service_plans', 'insurance_products', 'insurance_partner_links', 'insurance_import_batches', 'insurance_interventions'];
const text = (value, field, max = 128, optional = false) => {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value)) throw new RiskError(400, 'INVALID_FIELD', `${field} 必须为 ${max} 字符以内的有效文本`);
  return value.trim();
};
const identifier = (value, field) => {
  const result = text(value, field);
  if (!ID.test(result)) throw new RiskError(400, 'INVALID_IDENTIFIER', `${field} 格式无效`);
  return result;
};
const iso = (value, field, optional = false) => {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !/(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new RiskError(400, 'INVALID_TIME', `${field} 必须为带时区的 ISO 8601 时间`);
  return new Date(value).toISOString();
};
const choice = (value, allowed, field) => {
  if (!allowed.includes(value)) throw new RiskError(400, 'INVALID_ENUM', `${field} 不在允许值内`, { allowed });
  return value;
};
const list = (value, field, mapper = (x) => identifier(x, field), min = 1) => {
  if (!Array.isArray(value) || value.length < min || value.length > 1000 || new Set(value).size !== value.length) throw new RiskError(400, 'INVALID_LIST', `${field} 必须为有效且不重复的数组`);
  return value.map(mapper);
};
const uid = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const object = (value, field, max = 16384) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RiskError(400, 'INVALID_OBJECT', `${field} 必须为对象`);
  const result = structuredClone(value);
  if (JSON.stringify(result).length > max) throw new RiskError(400, 'OBJECT_TOO_LARGE', `${field} 超过大小限制`);
  return result;
};

export class InsurancePlatformService {
  constructor({ repository, deviceDirectory, riskService, clock = Date.now }) {
    if (!repository || !deviceDirectory || !riskService) throw new Error('InsurancePlatformService requires repository, deviceDirectory and riskService');
    Object.assign(this, { repository, devices: deviceDirectory, risk: riskService, clock });
  }
  now() { return new Date(this.clock()).toISOString(); }
  get(tenant, collection, key, label = 'RECORD') {
    const value = this.repository.get(tenant, collection, key);
    if (!value) throw new RiskError(404, `${label}_NOT_FOUND`, `${label} 不存在或不属于当前工作区`);
    return value;
  }
  all(tenant, collection) { return this.repository.list(tenant, collection); }
  save(tenant, collection, key, value, eventType, audit = {}) {
    const saved = this.repository.save(tenant, collection, key, value);
    this.repository.audit(tenant, eventType, key, null, { ...audit, simulation: true });
    return saved;
  }
  org(tenant, id, roles = []) {
    const value = this.get(tenant, 'insurance_organizations', identifier(id, 'organization_id'), 'ORGANIZATION');
    if (roles.length && !roles.includes(value.role)) throw new RiskError(409, 'ORGANIZATION_ROLE_MISMATCH', '机构角色不符合此业务');
    return value;
  }
  asset(tenant, id) { return this.get(tenant, 'insurance_assets', identifier(id, 'asset_id'), 'ASSET'); }
  registerOrganization(tenant, input, options = {}) {
    const record = {
      organization_id: identifier(input.organization_id, 'organization_id'), tenant_id: tenant,
      legal_name: text(input.legal_name, 'legal_name', 256), display_name: text(input.display_name, 'display_name', 128),
      role: choice(input.role, ROLES, 'role'), registration_ref: text(input.registration_ref, 'registration_ref', 128, true),
      service_regions: Array.isArray(input.service_regions) ? list(input.service_regions, 'service_regions', (x) => text(x, 'service_region', 64), 0) : [],
      status: choice(input.status || 'ACTIVE', ['ACTIVE', 'SUSPENDED', 'INACTIVE'], 'status'),
      public_profile_approved: input.public_profile_approved === true,
      created_by: identifier(input.operator_id, 'operator_id'), created_at: this.now(), evidence_type: 'DECLARED_ORGANIZATION', simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_organizations', record.organization_id)) throw new RiskError(409, 'ORGANIZATION_EXISTS', '机构 ID 已存在');
    return this.save(tenant, 'insurance_organizations', record.organization_id, record, 'INSURANCE_ORGANIZATION_REGISTERED', { organization_id: record.organization_id, role: record.role, operator_id: record.created_by });
  }
  listOrganizations(tenant) { return this.all(tenant, 'insurance_organizations'); }
  registerModel(tenant, input, options = {}) {
    this.org(tenant, input.oem_org_id, ['OEM']);
    const record = {
      model_id: identifier(input.model_id, 'model_id'), tenant_id: tenant, oem_org_id: input.oem_org_id,
      model_name: text(input.model_name, 'model_name', 128), asset_class: choice(input.asset_class, ASSET_CLASSES, 'asset_class'),
      variant: text(input.variant, 'variant', 128, true), firmware_baseline: text(input.firmware_baseline, 'firmware_baseline', 128, true),
      specifications: object(input.specifications || {}, 'specifications'), evidence_type: 'DECLARED_MODEL', created_by: identifier(input.operator_id, 'operator_id'), created_at: this.now(), simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_models', record.model_id)) throw new RiskError(409, 'MODEL_EXISTS', '型号 ID 已存在');
    return this.save(tenant, 'insurance_models', record.model_id, record, 'INSURANCE_MODEL_REGISTERED', { model_id: record.model_id, oem_org_id: record.oem_org_id });
  }
  listModels(tenant) { return this.all(tenant, 'insurance_models'); }
  registerAsset(tenant, input, options = {}) {
    this.get(tenant, 'insurance_models', identifier(input.model_id, 'model_id'), 'MODEL');
    this.org(tenant, input.owner_org_id, ['OPERATOR', 'OEM', 'FINANCER']);
    if (input.device_id && !this.devices.get(tenant, input.device_id)) throw new RiskError(404, 'DEVICE_NOT_FOUND', '关联的连接器设备尚未登记');
    const record = {
      asset_id: identifier(input.asset_id, 'asset_id'), tenant_id: tenant, model_id: input.model_id,
      device_id: input.device_id ? identifier(input.device_id, 'device_id') : null, owner_org_id: input.owner_org_id,
      serial_ref: text(input.serial_ref, 'serial_ref', 128), regulatory_id_ref: text(input.regulatory_id_ref, 'regulatory_id_ref', 128, true),
      manufacture_date: text(input.manufacture_date, 'manufacture_date', 32, true),
      lifecycle_state: choice(input.lifecycle_state || 'REGISTERED', ['REGISTERED', 'ACTIVE', 'SUSPENDED', 'UNDER_MAINTENANCE', 'RETIRED'], 'lifecycle_state'),
      commissioned_at: iso(input.commissioned_at, 'commissioned_at', true), created_by: identifier(input.operator_id, 'operator_id'),
      created_at: this.now(), evidence_type: 'DECLARED_ASSET', simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_assets', record.asset_id)) throw new RiskError(409, 'ASSET_EXISTS', '设备资产 ID 已存在');
    return this.save(tenant, 'insurance_assets', record.asset_id, record, 'INSURANCE_ASSET_REGISTERED', { asset_id: record.asset_id, device_id: record.device_id, owner_org_id: record.owner_org_id });
  }
  listAssets(tenant) { return this.all(tenant, 'insurance_assets'); }
  registerComponent(tenant, input, options = {}) {
    this.org(tenant, input.manufacturer_org_id, ['COMPONENT_SUPPLIER', 'OEM']);
    const record = {
      component_model_id: identifier(input.component_model_id, 'component_model_id'), tenant_id: tenant,
      component_type: choice(input.component_type, COMPONENT_TYPES, 'component_type'), model_name: text(input.model_name, 'model_name', 128),
      manufacturer_org_id: input.manufacturer_org_id, origin_state: choice(input.origin_state || 'UNKNOWN', ['OEM_NEW', 'OEM_USED', 'THIRD_PARTY', 'UNKNOWN'], 'origin_state'),
      certification_state: choice(input.certification_state || 'UNKNOWN', ['CERTIFIED', 'NOT_CERTIFIED', 'EXPIRED', 'REVOKED', 'UNKNOWN'], 'certification_state'),
      maintenance_interval: text(input.maintenance_interval, 'maintenance_interval', 128, true), specifications: object(input.specifications || {}, 'specifications'),
      created_by: identifier(input.operator_id, 'operator_id'), created_at: this.now(), evidence_type: 'DECLARED_COMPONENT_MODEL', simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_components', record.component_model_id)) throw new RiskError(409, 'COMPONENT_MODEL_EXISTS', '零部件型号已存在');
    return this.save(tenant, 'insurance_components', record.component_model_id, record, 'INSURANCE_COMPONENT_MODEL_REGISTERED', { component_model_id: record.component_model_id, manufacturer_org_id: record.manufacturer_org_id, certification_state: record.certification_state });
  }
  listComponents(tenant) { return this.all(tenant, 'insurance_components'); }
  registerComponentInstance(tenant, input, options = {}) {
    this.get(tenant, 'insurance_components', identifier(input.component_model_id, 'component_model_id'), 'COMPONENT_MODEL');
    const record = {
      instance_id: identifier(input.instance_id, 'instance_id'), tenant_id: tenant, component_model_id: input.component_model_id,
      serial_ref: text(input.serial_ref, 'serial_ref', 128), lot_ref: text(input.lot_ref, 'lot_ref', 128, true),
      manufacture_date: text(input.manufacture_date, 'manufacture_date', 32, true), status: choice(input.status || 'IN_STOCK', ['IN_STOCK', 'IN_SERVICE', 'REMOVED', 'UNDER_REVIEW', 'RECYCLED', 'DISPOSED'], 'status'),
      created_by: identifier(input.operator_id, 'operator_id'), created_at: this.now(), evidence_type: 'DECLARED_COMPONENT_INSTANCE', simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_component_instances', record.instance_id)) throw new RiskError(409, 'COMPONENT_INSTANCE_EXISTS', '零部件实例已存在');
    return this.save(tenant, 'insurance_component_instances', record.instance_id, record, 'INSURANCE_COMPONENT_INSTANCE_REGISTERED', { instance_id: record.instance_id, component_model_id: record.component_model_id });
  }
  listComponentInstances(tenant) { return this.all(tenant, 'insurance_component_instances'); }
  createMaintenance(tenant, input, options = {}) {
    this.asset(tenant, input.asset_id);
    this.org(tenant, input.provider_org_id, ['MAINTAINER', 'OEM']);
    const record = {
      work_order_id: identifier(input.work_order_id || uid('workorder'), 'work_order_id'), tenant_id: tenant, asset_id: input.asset_id,
      provider_org_id: input.provider_org_id, work_type: choice(input.work_type, ['REPAIR', 'PREVENTIVE', 'INSPECTION', 'CALIBRATION', 'RESIDUAL_ASSESSMENT', 'RECALL'], 'work_type'),
      state: 'OPEN', diagnosis: text(input.diagnosis, 'diagnosis', 2000), operator_id: identifier(input.operator_id, 'operator_id'),
      opened_at: this.now(), completed_at: null, calibration_state: 'UNKNOWN', residual_state: null,
      evidence_ref: text(input.evidence_ref, 'evidence_ref', 512), evidence_type: 'SIMULATED_MAINTENANCE_ORDER', simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_maintenance', record.work_order_id)) throw new RiskError(409, 'WORK_ORDER_EXISTS', '工单已存在');
    return this.save(tenant, 'insurance_maintenance', record.work_order_id, record, 'INSURANCE_MAINTENANCE_OPENED', { work_order_id: record.work_order_id, asset_id: record.asset_id, provider_org_id: record.provider_org_id });
  }
  listMaintenance(tenant) { return this.all(tenant, 'insurance_maintenance'); }
  completeMaintenance(tenant, id, input) {
    const current = this.get(tenant, 'insurance_maintenance', identifier(id, 'work_order_id'), 'WORK_ORDER');
    if (current.state === 'COMPLETED') return { ...current, duplicate: true };
    if (current.state === 'CANCELLED') throw new RiskError(409, 'WORK_ORDER_CANCELLED', '已取消工单不得完成');
    const completed = {
      ...current, state: 'COMPLETED', completed_at: this.now(), completed_by: identifier(input.completed_by, 'completed_by'),
      completion_report: text(input.completion_report, 'completion_report', 2000),
      calibration_state: choice(input.calibration_state, ['NOT_REQUIRED', 'PENDING', 'COMPLETED', 'FAILED', 'UNKNOWN'], 'calibration_state'),
      residual_state: choice(input.residual_state || 'UNKNOWN', ['REUSE', 'REPAIR', 'RECYCLE', 'DISPOSE', 'UNKNOWN'], 'residual_state'),
      completion_evidence_ref: text(input.completion_evidence_ref, 'completion_evidence_ref', 512), evidence_type: 'SIMULATED_MAINTENANCE_COMPLETION',
    };
    return this.save(tenant, 'insurance_maintenance', current.work_order_id, completed, 'INSURANCE_MAINTENANCE_COMPLETED', { work_order_id: current.work_order_id, asset_id: current.asset_id, completed_by: completed.completed_by, calibration_state: completed.calibration_state, residual_state: completed.residual_state });
  }
  recordComponentAction(tenant, input, options = {}) {
    this.asset(tenant, input.asset_id);
    this.get(tenant, 'insurance_component_instances', identifier(input.instance_id, 'instance_id'), 'COMPONENT_INSTANCE');
    if (input.work_order_id) this.get(tenant, 'insurance_maintenance', identifier(input.work_order_id, 'work_order_id'), 'WORK_ORDER');
    const action = choice(input.action, ['INSTALL', 'REMOVE', 'REPLACE', 'CALIBRATE', 'INSPECT'], 'action');
    const record = {
      installation_id: identifier(input.installation_id || uid('installation'), 'installation_id'), tenant_id: tenant, asset_id: input.asset_id, instance_id: input.instance_id,
      work_order_id: input.work_order_id || null, action, occurred_at: iso(input.occurred_at || this.now(), 'occurred_at'),
      operator_id: identifier(input.operator_id, 'operator_id'), calibration_state: choice(input.calibration_state || 'UNKNOWN', ['NOT_REQUIRED', 'PENDING', 'COMPLETED', 'FAILED', 'UNKNOWN'], 'calibration_state'),
      evidence_ref: text(input.evidence_ref, 'evidence_ref', 512), notes: text(input.notes, 'notes', 1000, true), evidence_type: 'SIMULATED_COMPONENT_ACTION', simulation: true,
    };
    if (options.dryRun) return record;
    const saved = this.save(tenant, 'insurance_installations', record.installation_id, record, 'INSURANCE_COMPONENT_ACTION_RECORDED', { installation_id: record.installation_id, asset_id: record.asset_id, instance_id: record.instance_id, action, work_order_id: record.work_order_id, calibration_state: record.calibration_state });
    const instance = this.get(tenant, 'insurance_component_instances', record.instance_id, 'COMPONENT_INSTANCE');
    const status = ['INSTALL', 'REPLACE'].includes(action) ? 'IN_SERVICE' : action === 'REMOVE' ? 'REMOVED' : instance.status;
    this.save(tenant, 'insurance_component_instances', instance.instance_id, { ...instance, status }, 'INSURANCE_COMPONENT_INSTANCE_STATUS', { instance_id: instance.instance_id, status, installation_id: record.installation_id });
    return saved;
  }
  listInstallations(tenant) { return this.all(tenant, 'insurance_installations'); }
  registerOperator(tenant, input, options = {}) {
    this.org(tenant, input.organization_id, ['OPERATOR', 'OEM', 'MAINTAINER', 'INSPECTION', 'BROKER', 'INSURER']);
    const record = {
      operator_id: identifier(input.operator_id, 'operator_id'), tenant_id: tenant, organization_id: input.organization_id,
      display_alias: text(input.display_alias, 'display_alias', 128), subject_ref: text(input.subject_ref, 'subject_ref', 128),
      role: choice(input.role, ['PILOT', 'REMOTE_OPERATOR', 'SAFETY_OFFICER', 'MAINTAINER', 'CLAIMS_HANDLER', 'REVIEWER', 'OTHER'], 'role'),
      privacy_notice_ref: text(input.privacy_notice_ref, 'privacy_notice_ref', 512), data_purpose: text(input.data_purpose, 'data_purpose', 512),
      retention_until: iso(input.retention_until, 'retention_until'), created_by: identifier(input.created_by, 'created_by'), created_at: this.now(),
      evidence_type: 'PSEUDONYMOUS_OPERATOR_RECORD', simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_operators', record.operator_id)) throw new RiskError(409, 'OPERATOR_EXISTS', '操作员 ID 已存在');
    return this.save(tenant, 'insurance_operators', record.operator_id, record, 'INSURANCE_OPERATOR_REGISTERED', { operator_id: record.operator_id, organization_id: record.organization_id, role: record.role, evidence_type: record.evidence_type });
  }
  listOperators(tenant) { return this.all(tenant, 'insurance_operators'); }
  registerCredential(tenant, input, options = {}) {
    const subjectType = choice(input.subject_type, ['ORGANIZATION', 'OPERATOR', 'ASSET', 'COMPONENT_MODEL'], 'subject_type');
    const collections = { ORGANIZATION: 'insurance_organizations', OPERATOR: 'insurance_operators', ASSET: 'insurance_assets', COMPONENT_MODEL: 'insurance_components' };
    this.get(tenant, collections[subjectType], identifier(input.subject_id, 'subject_id'), 'CREDENTIAL_SUBJECT');
    const from = iso(input.valid_from, 'valid_from');
    const until = iso(input.valid_until, 'valid_until');
    if (Date.parse(until) <= Date.parse(from)) throw new RiskError(400, 'INVALID_CREDENTIAL_WINDOW', '证书有效期无效');
    const record = {
      credential_id: identifier(input.credential_id, 'credential_id'), tenant_id: tenant, subject_type: subjectType, subject_id: input.subject_id,
      credential_type: text(input.credential_type, 'credential_type', 128), issuer: text(input.issuer, 'issuer', 256),
      valid_from: from, valid_until: until, verification_state: choice(input.verification_state || 'DECLARED', ['DECLARED', 'VERIFIED', 'UNKNOWN', 'EXPIRED', 'REVOKED'], 'verification_state'),
      evidence_ref: text(input.evidence_ref, 'evidence_ref', 512), scope: text(input.scope, 'scope', 1000),
      created_by: identifier(input.created_by, 'created_by'), created_at: this.now(), evidence_type: 'DECLARED_CREDENTIAL', simulation: true,
    };
    if (record.verification_state === 'VERIFIED') record.evidence_type = 'VERIFIED_CREDENTIAL_REFERENCE';
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_credentials', record.credential_id)) throw new RiskError(409, 'CREDENTIAL_EXISTS', '证书或资质记录已存在');
    return this.save(tenant, 'insurance_credentials', record.credential_id, record, 'INSURANCE_CREDENTIAL_REGISTERED', { credential_id: record.credential_id, subject_type: subjectType, subject_id: record.subject_id, verification_state: record.verification_state, valid_until: record.valid_until });
  }
  listCredentials(tenant) { return this.all(tenant, 'insurance_credentials'); }
  recordObservation(tenant, input, options = {}) {
    this.asset(tenant, input.asset_id);
    this.get(tenant, 'insurance_operators', identifier(input.operator_id, 'operator_id'), 'OPERATOR');
    if (input.battery_percent !== undefined && (typeof input.battery_percent !== 'number' || !Number.isFinite(input.battery_percent) || input.battery_percent < 0 || input.battery_percent > 100)) throw new RiskError(400, 'INVALID_BATTERY', 'battery_percent 必须为 0–100 的有限数值');
    const record = {
      observation_id: identifier(input.observation_id || uid('observation'), 'observation_id'), tenant_id: tenant, asset_id: input.asset_id, operator_id: input.operator_id,
      observed_at: iso(input.observed_at || this.now(), 'observed_at'), control_mode: choice(input.control_mode, ['AUTONOMOUS', 'MANUAL', 'REMOTE', 'SUPERVISED', 'MAINTENANCE', 'UNKNOWN'], 'control_mode'),
      control_session_id: text(input.control_session_id, 'control_session_id', 128, true), health_state: choice(input.health_state, ['NORMAL', 'WARNING', 'FAULT', 'UNKNOWN'], 'health_state'),
      battery_percent: input.battery_percent ?? null, readings: object(input.readings || {}, 'readings'), evidence_ref: text(input.evidence_ref, 'evidence_ref', 512),
      created_at: this.now(), evidence_type: 'SIMULATED_RUNTIME_OBSERVATION', simulation: true,
    };
    if (options.dryRun) return record;
    return this.save(tenant, 'insurance_observations', record.observation_id, record, 'INSURANCE_RUNTIME_OBSERVED', { observation_id: record.observation_id, asset_id: record.asset_id, operator_id: record.operator_id, control_mode: record.control_mode, health_state: record.health_state });
  }
  listObservations(tenant) { return this.all(tenant, 'insurance_observations'); }
  recordInspection(tenant, input, options = {}) {
    this.asset(tenant, input.asset_id);
    this.org(tenant, input.organization_id, ['INSPECTION', 'CERTIFICATION']);
    const record = {
      inspection_id: identifier(input.inspection_id || uid('inspection'), 'inspection_id'), tenant_id: tenant, asset_id: input.asset_id, organization_id: input.organization_id,
      report_type: choice(input.report_type, ['PRE_OPERATION', 'PERIODIC', 'DAMAGE', 'CALIBRATION', 'CERTIFICATION', 'OTHER'], 'report_type'),
      standard_refs: list(input.standard_refs, 'standard_refs', (x) => text(x, 'standard_ref', 128)),
      result: choice(input.result, ['PASS', 'FAIL', 'CONDITIONAL', 'UNKNOWN'], 'result'),
      findings: list(input.findings || [], 'findings', (x) => text(x, 'finding', 1000), 0),
      issued_at: iso(input.issued_at || this.now(), 'issued_at'), valid_until: iso(input.valid_until, 'valid_until', true),
      verification_state: choice(input.verification_state || 'DECLARED', ['DECLARED', 'VERIFIED', 'UNKNOWN', 'REJECTED'], 'verification_state'),
      evidence_ref: text(input.evidence_ref, 'evidence_ref', 512), created_by: identifier(input.operator_id, 'operator_id'),
      created_at: this.now(), risk_intervention_id: null, evidence_type: 'SIMULATED_INSPECTION_REPORT', simulation: true,
    };
    if (options.dryRun) return record;
    return this.save(tenant, 'insurance_inspections', record.inspection_id, record, 'INSURANCE_INSPECTION_RECORDED', { inspection_id: record.inspection_id, asset_id: record.asset_id, organization_id: record.organization_id, result: record.result, verification_state: record.verification_state });
  }
  listInspections(tenant) { return this.all(tenant, 'insurance_inspections'); }
  registerServicePlan(tenant, input, options = {}) {
    this.org(tenant, input.provider_org_id, ['OEM', 'MAINTAINER', 'INSURER']);
    for (const assetId of input.asset_ids || []) this.asset(tenant, assetId);
    const from = iso(input.valid_from, 'valid_from');
    const until = iso(input.valid_until, 'valid_until');
    if (Date.parse(until) <= Date.parse(from)) throw new RiskError(400, 'INVALID_PLAN_WINDOW', '服务计划有效期无效');
    const record = {
      plan_id: identifier(input.plan_id, 'plan_id'), tenant_id: tenant, provider_org_id: input.provider_org_id,
      plan_type: choice(input.plan_type, ['WARRANTY', 'EXTENDED_WARRANTY', 'SERVICE_CONTRACT', 'INSURANCE_POLICY', 'MAINTENANCE_PACKAGE'], 'plan_type'),
      asset_ids: list(input.asset_ids, 'asset_ids'), valid_from: from, valid_until: until,
      entitlements: list(input.entitlements, 'entitlements', (x) => object(x, 'entitlement')),
      verification_state: choice(input.verification_state || 'DECLARED', ['DECLARED', 'VERIFIED', 'UNKNOWN'], 'verification_state'),
      document_ref: text(input.document_ref, 'document_ref', 512), created_by: identifier(input.operator_id, 'operator_id'), created_at: this.now(), evidence_type: 'DECLARED_SERVICE_PLAN', simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_service_plans', record.plan_id)) throw new RiskError(409, 'SERVICE_PLAN_EXISTS', '服务计划已存在');
    return this.save(tenant, 'insurance_service_plans', record.plan_id, record, 'INSURANCE_SERVICE_PLAN_REGISTERED', { plan_id: record.plan_id, provider_org_id: record.provider_org_id, plan_type: record.plan_type, verification_state: record.verification_state });
  }
  listServicePlans(tenant) { return this.all(tenant, 'insurance_service_plans'); }
  registerInsuranceProduct(tenant, input, options = {}) {
    this.org(tenant, input.insurer_org_id, ['INSURER']);
    if (input.broker_org_id) this.org(tenant, input.broker_org_id, ['BROKER']);
    const from = iso(input.effective_from, 'effective_from');
    const until = iso(input.effective_to, 'effective_to');
    if (Date.parse(until) <= Date.parse(from)) throw new RiskError(400, 'INVALID_PRODUCT_WINDOW', '产品有效期无效');
    const record = {
      product_id: identifier(input.product_id, 'product_id'), tenant_id: tenant, insurer_org_id: input.insurer_org_id, broker_org_id: input.broker_org_id || null,
      product_code: text(input.product_code, 'product_code', 64), product_name: text(input.product_name, 'product_name', 256),
      coverage: list(input.coverage, 'coverage', (x) => choice(x, ['THIRD_PARTY_LIABILITY', 'HULL_DAMAGE', 'OPERATOR_ACCIDENT', 'CARGO', 'CYBER_DATA', 'RECALL', 'OTHER'], 'coverage')),
      terms_version: text(input.terms_version, 'terms_version', 64), effective_from: from, effective_to: until,
      review_state: choice(input.review_state || 'DRAFT', ['DRAFT', 'UNDER_REVIEW', 'PILOT_AUTHORIZED', 'SUSPENDED'], 'review_state'),
      regulatory_filing_state: 'NOT_VERIFIED', document_ref: text(input.document_ref, 'document_ref', 512),
      created_by: identifier(input.operator_id, 'operator_id'), created_at: this.now(), evidence_type: 'SIMULATED_INSURANCE_PRODUCT', automatic_pricing: false, automatic_underwriting: false, simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_products', record.product_id)) throw new RiskError(409, 'INSURANCE_PRODUCT_EXISTS', '保险产品已存在');
    return this.save(tenant, 'insurance_products', record.product_id, record, 'INSURANCE_PRODUCT_REGISTERED', { product_id: record.product_id, insurer_org_id: record.insurer_org_id, broker_org_id: record.broker_org_id, review_state: record.review_state, regulatory_filing_state: record.regulatory_filing_state });
  }
  listInsuranceProducts(tenant) { return this.all(tenant, 'insurance_products'); }
  registerPartnerLink(tenant, input, options = {}) {
    this.org(tenant, input.from_org_id);
    this.org(tenant, input.to_org_id);
    if (input.from_org_id === input.to_org_id) throw new RiskError(400, 'SELF_LINK_NOT_ALLOWED', '合作双方不得为同一机构');
    const from = iso(input.valid_from, 'valid_from');
    const until = iso(input.valid_until, 'valid_until');
    if (Date.parse(until) <= Date.parse(from)) throw new RiskError(400, 'INVALID_PARTNERSHIP_WINDOW', '合作有效期无效');
    const record = {
      link_id: identifier(input.link_id, 'link_id'), tenant_id: tenant, from_org_id: input.from_org_id, to_org_id: input.to_org_id,
      relation_type: choice(input.relation_type, ['UNDERWRITING', 'BROKERAGE', 'MAINTENANCE', 'INSPECTION', 'CERTIFICATION', 'DATA_SERVICE', 'FINANCING', 'REINSURANCE', 'OTHER'], 'relation_type'),
      agreement_ref: text(input.agreement_ref, 'agreement_ref', 512), valid_from: from, valid_until: until,
      verification_state: choice(input.verification_state || 'DECLARED', ['DECLARED', 'VERIFIED', 'UNKNOWN'], 'verification_state'),
      publicity_state: choice(input.publicity_state || 'PRIVATE', ['PRIVATE', 'PUBLIC_APPROVED'], 'publicity_state'),
      created_by: identifier(input.operator_id, 'operator_id'), created_at: this.now(), evidence_type: 'DECLARED_PARTNERSHIP', simulation: true,
    };
    if (options.dryRun) return record;
    if (this.repository.get(tenant, 'insurance_partner_links', record.link_id)) throw new RiskError(409, 'PARTNER_LINK_EXISTS', '合作关系已存在');
    return this.save(tenant, 'insurance_partner_links', record.link_id, record, 'INSURANCE_PARTNER_LINK_REGISTERED', { link_id: record.link_id, from_org_id: record.from_org_id, to_org_id: record.to_org_id, relation_type: record.relation_type, verification_state: record.verification_state, publicity_state: record.publicity_state });
  }
  listPartnerLinks(tenant) { return this.all(tenant, 'insurance_partner_links'); }
  importRecords(tenant, input) {
    const resource = choice(input.resource, ['organizations', 'models', 'assets', 'component_models', 'component_instances', 'operators', 'credentials', 'observations', 'inspections', 'service_plans', 'insurance_products', 'partner_links'], 'resource');
    if (!Array.isArray(input.records) || input.records.length < 1 || input.records.length > 500) throw new RiskError(400, 'INVALID_IMPORT_ROWS', '每次导入须为 1–500 条记录');
    const operatorId = identifier(input.operator_id, 'operator_id');
    const dryRun = input.dry_run !== false;
    const methods = {
      organizations: 'registerOrganization', models: 'registerModel', assets: 'registerAsset', component_models: 'registerComponent', component_instances: 'registerComponentInstance', operators: 'registerOperator', credentials: 'registerCredential', observations: 'recordObservation', inspections: 'recordInspection', service_plans: 'registerServicePlan', insurance_products: 'registerInsuranceProduct', partner_links: 'registerPartnerLink',
    };
    const idFields = {
      organizations: 'organization_id', models: 'model_id', assets: 'asset_id', component_models: 'component_model_id', component_instances: 'instance_id', operators: 'operator_id', credentials: 'credential_id', observations: 'observation_id', inspections: 'inspection_id', service_plans: 'plan_id', insurance_products: 'product_id', partner_links: 'link_id',
    };
    const rows = [];
    for (const [index, source] of input.records.entries()) {
      try {
        if (!source || typeof source !== 'object' || Array.isArray(source)) throw new RiskError(400, 'INVALID_IMPORT_ROW', '导入行必须为对象');
        const result = this[methods[resource]](tenant, { operator_id: operatorId, created_by: operatorId, ...source }, { dryRun });
        rows.push({ row: index + 1, status: dryRun ? 'VALID' : 'IMPORTED', record_id: result[idFields[resource]] });
      } catch (error) {
        rows.push({ row: index + 1, status: 'ERROR', code: error.code || 'IMPORT_ERROR', message: error.message });
      }
    }
    const errors = rows.filter((row) => row.status === 'ERROR').length;
    const batch = {
      batch_id: uid('import'), tenant_id: tenant, resource, dry_run: dryRun, row_count: rows.length,
      success_count: rows.length - errors, error_count: errors, state: dryRun ? (errors ? 'VALIDATION_FAILED' : 'VALIDATED') : errors === 0 ? 'COMPLETED' : errors === rows.length ? 'FAILED' : 'PARTIAL',
      rows, operator_id: operatorId, created_at: this.now(), evidence_type: dryRun ? 'IMPORT_VALIDATION_ONLY' : 'SIMULATED_IMPORT_BATCH', simulation: true,
    };
    return this.save(tenant, 'insurance_import_batches', batch.batch_id, batch, 'INSURANCE_IMPORT_BATCH_RECORDED', { batch_id: batch.batch_id, resource, dry_run: dryRun, row_count: batch.row_count, error_count: errors, operator_id: operatorId });
  }
  listImportBatches(tenant) { return this.all(tenant, 'insurance_import_batches'); }
  linkInspectionRisk(tenant, inspectionId, input) {
    const inspection = this.get(tenant, 'insurance_inspections', identifier(inspectionId, 'inspection_id'), 'INSPECTION');
    if (inspection.result === 'PASS') throw new RiskError(409, 'INSPECTION_PASSED', '通过报告不自动创建风险减量异常');
    const asset = this.asset(tenant, inspection.asset_id);
    if (!asset.device_id) throw new RiskError(409, 'DEVICE_NOT_LINKED', '资产尚未关联连接器设备，不能复用既有风险库闭环');
    const interventionId = `intervention_${inspection.inspection_id}`;
    const existing = this.repository.get(tenant, 'insurance_interventions', interventionId);
    if (existing) return { ...existing, duplicate: true };
    const operatorId = identifier(input.operator_id, 'operator_id');
    const event = this.risk.createEvent(tenant, {
      event_id: `risk_${inspection.inspection_id}`, event_type: 'DEVICE_FAULT', occurred_at: inspection.issued_at, device_id: asset.device_id,
      operator_id: operatorId, operator_role: 'MAINTAINER', source: 'SIMULATOR', severity: inspection.result === 'FAIL' ? 4 : 3,
      exposure: 0.5, vulnerability: 0.6, uncertainty: inspection.verification_state === 'VERIFIED' ? 0.2 : 0.5,
      description: `检测报告 ${inspection.inspection_id} 为 ${inspection.result}，触发模拟风险减量复核；不自动决定保险责任。`,
      evidence: [{ evidence_id: `evidence_${inspection.inspection_id}`, evidence_type: inspection.evidence_type, source: 'SIMULATED_INSPECTION_REFERENCE' }],
    });
    const assessment = this.risk.assess(tenant, event.event_id, { operator_id: operatorId });
    const dueAt = input.due_at || new Date(this.clock() + 24 * 3600_000).toISOString();
    const existingMitigation = this.risk.listMitigations(tenant).find((item) => item.event_id === event.event_id);
    const mitigation = existingMitigation || this.risk.createMitigation(tenant, { event_id: event.event_id, action_type: 'CHECK_DEVICE', operator_id: operatorId, operator_role: 'MAINTAINER', due_at: dueAt });
    const intervention = {
      intervention_id: interventionId, tenant_id: tenant, inspection_id: inspection.inspection_id, asset_id: asset.asset_id,
      event_id: event.event_id, assessment_id: assessment.assessment_id, action_id: mitigation.action_id,
      operator_id: operatorId, created_at: this.now(), evidence_type: 'SIMULATED_INSPECTION_RISK_LINK', automatic_device_control: false, coverage_determined: false, simulation: true,
    };
    const saved = this.save(tenant, 'insurance_interventions', interventionId, intervention, 'INSURANCE_INSPECTION_RISK_LINKED', { intervention_id: interventionId, inspection_id: inspection.inspection_id, asset_id: asset.asset_id, event_id: event.event_id, assessment_id: assessment.assessment_id, action_id: mitigation.action_id });
    this.save(tenant, 'insurance_inspections', inspection.inspection_id, { ...inspection, risk_intervention_id: interventionId }, 'INSURANCE_INSPECTION_RISK_LINK_BACKREFERENCE', { inspection_id: inspection.inspection_id, risk_intervention_id: interventionId });
    return saved;
  }
  listInterventions(tenant) { return this.all(tenant, 'insurance_interventions'); }
  platformCatalog() {
    return {
      module: 'OUSIF_INSURANCE_PLATFORM', version: '0.2.0-draft.0', organization_roles: ROLES, asset_classes: ASSET_CLASSES, component_types: COMPONENT_TYPES,
      collections: COLLECTIONS, import_resources: ['organizations', 'models', 'assets', 'component_models', 'component_instances', 'operators', 'credentials', 'observations', 'inspections', 'service_plans', 'insurance_products', 'partner_links'],
      csv_limit_rows: 500, simulation: true, live_insurer_connection: false, automatic_underwriting: false, automatic_pricing: false, automatic_claim_decision: false,
      boundary: '服务计划、维保权益、检测报告和保险保单分别建模；模拟数据不得用于真实承保、费率或赔付决定。',
    };
  }
  platformOverview(tenant) {
    const counts = Object.fromEntries(COLLECTIONS.map((collection) => [collection, this.all(tenant, collection).length]));
    return {
      counts, inspection_open_risks: this.all(tenant, 'insurance_inspections').filter((item) => item.result !== 'PASS').length,
      open_maintenance: this.all(tenant, 'insurance_maintenance').filter((item) => item.state !== 'COMPLETED' && item.state !== 'CANCELLED').length,
      pending_operator_credentials: this.all(tenant, 'insurance_credentials').filter((item) => item.subject_type === 'OPERATOR' && item.verification_state !== 'VERIFIED').length,
      database: this.repository.databaseOverview ? this.repository.databaseOverview(tenant) : null,
      simulation: true, live_insurer_connection: false, automatic_pricing: false, automatic_underwriting: false,
    };
  }
  platformBootstrap(tenant) {
    return {
      catalog: this.platformCatalog(), overview: this.platformOverview(tenant),
      organizations: this.listOrganizations(tenant), models: this.listModels(tenant), assets: this.listAssets(tenant),
      components: this.listComponents(tenant), component_instances: this.listComponentInstances(tenant), installations: this.listInstallations(tenant),
      operators: this.listOperators(tenant), credentials: this.listCredentials(tenant), observations: this.listObservations(tenant),
      inspections: this.listInspections(tenant), maintenance: this.listMaintenance(tenant), service_plans: this.listServicePlans(tenant),
      insurance_products: this.listInsuranceProducts(tenant), partner_links: this.listPartnerLinks(tenant), import_batches: this.listImportBatches(tenant),
      interventions: this.listInterventions(tenant), policies: this.risk.listPolicies(tenant), providers: this.risk.providers(), simulation: true,
    };
  }
  assetDossier(tenant, assetId) {
    const asset = this.asset(tenant, assetId);
    const filter = (collection, field = 'asset_id') => this.all(tenant, collection).filter((item) => item[field] === assetId);
    const installations = filter('insurance_installations');
    const instanceIds = new Set(installations.map((item) => item.instance_id));
    return {
      asset, model: this.get(tenant, 'insurance_models', asset.model_id, 'MODEL'),
      owner: this.org(tenant, asset.owner_org_id), component_instances: this.all(tenant, 'insurance_component_instances').filter((item) => instanceIds.has(item.instance_id)),
      installations, operator_ids: [...new Set(filter('insurance_observations').map((item) => item.operator_id))],
      observations: filter('insurance_observations'), inspections: filter('insurance_inspections'), maintenance: filter('insurance_maintenance'),
      service_plans: this.all(tenant, 'insurance_service_plans').filter((item) => item.asset_ids.includes(assetId)),
      risk_interventions: filter('insurance_interventions'), policies: asset.device_id ? this.risk.listPolicies(tenant).filter((item) => item.device_ids.includes(asset.device_id)) : [],
      risk_events: asset.device_id ? this.risk.listEvents(tenant).filter((item) => item.device_id === asset.device_id) : [],
      evidence_type: 'SIMULATED_ASSET_DOSSIER', simulation: true,
    };
  }
}
