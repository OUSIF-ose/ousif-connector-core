import test from 'node:test';
import assert from 'node:assert/strict';
import { RiskReductionService } from '../src/index.js';
import { InsurancePlatformService } from '../src/insurance-platform.js';

const NOW = Date.parse('2026-12-09T08:00:00.000Z');
const iso = (offset = 0) => new Date(NOW + offset).toISOString();
function setup() {
  const records = new Map();
  const audit = [];
  const repository = {
    get(tenant, collection, key) { return records.get(`${tenant}/${collection}/${key}`) || null; },
    list(tenant, collection) { return [...records.entries()].filter(([key]) => key.startsWith(`${tenant}/${collection}/`)).map(([, value]) => value); },
    save(tenant, collection, key, value) { records.set(`${tenant}/${collection}/${key}`, structuredClone(value)); return value; },
    audit(...args) { audit.push(args); },
  };
  const devices = { get(tenant, id) { return tenant === 'demo' && ['sim-d1', 'sim-x2'].includes(id) ? { device_id: id, simulation: true } : null; } };
  const risk = new RiskReductionService({ repository, deviceDirectory: devices, clock: () => NOW });
  const service = new InsurancePlatformService({ repository, deviceDirectory: devices, riskService: risk, clock: () => NOW });
  const org = (organization_id, role) => service.registerOrganization('demo', { organization_id, role, legal_name: `${organization_id} 模拟机构`, display_name: organization_id, operator_id: 'admin' });
  for (const [id, role] of [['org-oem', 'OEM'], ['org-operator', 'OPERATOR'], ['org-maintainer', 'MAINTAINER'], ['org-inspector', 'INSPECTION'], ['org-insurer', 'INSURER'], ['org-broker', 'BROKER'], ['org-supplier', 'COMPONENT_SUPPLIER']]) org(id, role);
  service.registerModel('demo', { model_id: 'model-d1', oem_org_id: 'org-oem', model_name: 'D1 Ultra 模拟型号', asset_class: 'ROBOT_DOG', specifications: { purpose: 'SIMULATION' }, operator_id: 'admin' });
  service.registerAsset('demo', { asset_id: 'asset-d1-01', model_id: 'model-d1', device_id: 'sim-d1', owner_org_id: 'org-operator', serial_ref: 'SIM-SERIAL-D1-01', lifecycle_state: 'ACTIVE', operator_id: 'admin' });
  return { service, risk, records, audit, org };
}

test('organization, model and asset registries preserve roles, identifiers and tenant isolation', () => {
  const { service } = setup();
  assert.equal(service.listOrganizations('demo').length, 7);
  assert.equal(service.listModels('demo')[0].oem_org_id, 'org-oem');
  assert.equal(service.listAssets('demo')[0].device_id, 'sim-d1');
  assert.throws(() => service.asset('other', 'asset-d1-01'), (error) => error.code === 'ASSET_NOT_FOUND');
  assert.throws(() => service.registerModel('demo', { model_id: 'model-bad', oem_org_id: 'org-insurer', model_name: '错误角色', asset_class: 'UAV', specifications: {}, operator_id: 'admin' }), (error) => error.code === 'ORGANIZATION_ROLE_MISMATCH');
  assert.throws(() => service.registerAsset('demo', { asset_id: 'asset-no-device', model_id: 'model-d1', device_id: 'unknown', owner_org_id: 'org-operator', serial_ref: 'SIM-1', operator_id: 'admin' }), (error) => error.code === 'DEVICE_NOT_FOUND');
});

test('component models separate origin and certification; installation and calibration remain traceable', () => {
  const { service } = setup();
  service.registerComponent('demo', { component_model_id: 'component-battery', component_type: 'BATTERY', model_name: '模拟原装电池', manufacturer_org_id: 'org-supplier', origin_state: 'OEM_USED', certification_state: 'UNKNOWN', specifications: { chemistry: 'SIMULATED' }, operator_id: 'admin' });
  service.registerComponentInstance('demo', { instance_id: 'battery-instance-01', component_model_id: 'component-battery', serial_ref: 'SIM-BATTERY-01', lot_ref: 'LOT-DEMO', operator_id: 'admin' });
  service.createMaintenance('demo', { work_order_id: 'work-01', asset_id: 'asset-d1-01', provider_org_id: 'org-maintainer', work_type: 'REPAIR', diagnosis: '模拟检测后更换电池', operator_id: 'operator.maintainer', evidence_ref: 'evidence-work-01' });
  const action = service.recordComponentAction('demo', { installation_id: 'install-01', asset_id: 'asset-d1-01', instance_id: 'battery-instance-01', work_order_id: 'work-01', action: 'REPLACE', calibration_state: 'COMPLETED', operator_id: 'operator.maintainer', evidence_ref: 'evidence-install-01' });
  assert.equal(action.calibration_state, 'COMPLETED');
  assert.equal(service.listComponentInstances('demo')[0].status, 'IN_SERVICE');
  const completed = service.completeMaintenance('demo', 'work-01', { completed_by: 'operator.maintainer', completion_report: '模拟维修和校准完成', calibration_state: 'COMPLETED', residual_state: 'REUSE', completion_evidence_ref: 'evidence-complete-01' });
  assert.equal(completed.state, 'COMPLETED');
  assert.equal(completed.residual_state, 'REUSE');
  assert.equal(service.assetDossier('demo', 'asset-d1-01').installations.length, 1);
});

test('operator registry uses pseudonymous references and observations retain control responsibility', () => {
  const { service } = setup();
  service.registerOperator('demo', { operator_id: 'operator.pilot', organization_id: 'org-operator', display_alias: '模拟操作员 A', subject_ref: 'PSEUDO-A', role: 'REMOTE_OPERATOR', privacy_notice_ref: 'notice-sim-v1', data_purpose: '模拟运行责任追溯', retention_until: iso(86400_000), created_by: 'admin' });
  service.registerCredential('demo', { credential_id: 'credential-pilot-01', subject_type: 'OPERATOR', subject_id: 'operator.pilot', credential_type: 'SIMULATED_TRAINING', issuer: '模拟培训机构', valid_from: iso(-1000), valid_until: iso(86400_000), verification_state: 'DECLARED', evidence_ref: 'evidence-credential-01', scope: '仅模拟培训记录', created_by: 'admin' });
  const observation = service.recordObservation('demo', { observation_id: 'observation-01', asset_id: 'asset-d1-01', operator_id: 'operator.pilot', observed_at: iso(-1000), control_mode: 'REMOTE', control_session_id: 'session-sim-01', health_state: 'WARNING', battery_percent: 80, readings: { vibration: 'SIMULATED' }, evidence_ref: 'evidence-observation-01' });
  assert.equal(observation.operator_id, 'operator.pilot');
  assert.equal(observation.control_mode, 'REMOTE');
  assert.equal(service.platformOverview('demo').pending_operator_credentials, 1);
  assert.throws(() => service.recordObservation('demo', { asset_id: 'asset-d1-01', operator_id: 'operator.pilot', control_mode: 'REMOTE', health_state: 'NORMAL', battery_percent: 101, readings: {}, evidence_ref: 'evidence-invalid' }), (error) => error.code === 'INVALID_BATTERY');
});

test('failed inspection links to the existing risk event, assessment and mitigation without duplication', () => {
  const { service, risk } = setup();
  const report = service.recordInspection('demo', { inspection_id: 'inspection-fail-01', asset_id: 'asset-d1-01', organization_id: 'org-inspector', report_type: 'PRE_OPERATION', standard_refs: ['OUSIF-DEMO-CHECK'], result: 'FAIL', findings: ['模拟自检未通过'], issued_at: iso(-1000), verification_state: 'DECLARED', evidence_ref: 'evidence-inspection-01', operator_id: 'operator.maintainer' });
  const linked = service.linkInspectionRisk('demo', report.inspection_id, { operator_id: 'operator.maintainer' });
  assert.equal(linked.event_id, 'risk_inspection-fail-01');
  assert.equal(linked.coverage_determined, false);
  assert.equal(risk.getEvent('demo', linked.event_id).device_id, 'sim-d1');
  assert.ok(risk.listMitigations('demo').some((item) => item.action_id === linked.action_id));
  assert.equal(service.linkInspectionRisk('demo', report.inspection_id, { operator_id: 'operator.maintainer' }).duplicate, true);
  assert.equal(risk.listMitigations('demo').length, 1);
  assert.throws(() => service.recordInspection('demo', { asset_id: 'asset-d1-01', organization_id: 'org-insurer', report_type: 'DAMAGE', standard_refs: ['X'], result: 'FAIL', findings: [], operator_id: 'admin', evidence_ref: 'evidence-role' }), (error) => error.code === 'ORGANIZATION_ROLE_MISMATCH');
});

test('CSV-equivalent record import supports validation-only and explicit partial results', () => {
  const { service } = setup();
  const records = [{ asset_id: 'asset-import-01', model_id: 'model-d1', device_id: 'sim-d1', owner_org_id: 'org-operator', serial_ref: 'SIM-IMPORT-01' }];
  const preview = service.importRecords('demo', { resource: 'assets', records, operator_id: 'admin' });
  assert.equal(preview.state, 'VALIDATED');
  assert.equal(preview.rows[0].record_id, 'asset-import-01', 'preview must reference the asset, not its parent model');
  assert.equal(service.listAssets('demo').length, 1);
  const committed = service.importRecords('demo', { resource: 'assets', records, operator_id: 'admin', dry_run: false });
  assert.equal(committed.state, 'COMPLETED');
  assert.equal(committed.rows[0].record_id, 'asset-import-01', 'committed batch must retain the imported asset ID');
  assert.equal(service.listAssets('demo').length, 2);
  const partial = service.importRecords('demo', { resource: 'assets', records: [{ asset_id: 'asset-import-02', model_id: 'missing', owner_org_id: 'org-operator', serial_ref: 'SIM-2' }], operator_id: 'admin', dry_run: false });
  assert.equal(partial.state, 'FAILED');
  assert.equal(partial.rows[0].code, 'MODEL_NOT_FOUND');
  assert.equal(service.listImportBatches('demo').length, 3);
});

test('insurance products and partnerships remain review records, not sales or underwriting decisions', () => {
  const { service } = setup();
  const product = service.registerInsuranceProduct('demo', { product_id: 'product-third-party', insurer_org_id: 'org-insurer', broker_org_id: 'org-broker', product_code: 'SIM-TPL', product_name: '模拟无人机第三者责任险', coverage: ['THIRD_PARTY_LIABILITY'], terms_version: 'SIM-1', effective_from: iso(-1000), effective_to: iso(86400_000), review_state: 'UNDER_REVIEW', document_ref: 'simulation://product/third-party', operator_id: 'admin' });
  assert.equal(product.regulatory_filing_state, 'NOT_VERIFIED');
  assert.equal(product.automatic_pricing, false);
  assert.equal(product.automatic_underwriting, false);
  const link = service.registerPartnerLink('demo', { link_id: 'link-insurer-broker', from_org_id: 'org-insurer', to_org_id: 'org-broker', relation_type: 'BROKERAGE', agreement_ref: 'simulation://agreement/1', valid_from: iso(-1000), valid_until: iso(86400_000), verification_state: 'DECLARED', operator_id: 'admin' });
  assert.equal(link.publicity_state, 'PRIVATE');
  assert.equal(service.platformCatalog().live_insurer_connection, false);
  assert.throws(() => service.registerInsuranceProduct('demo', { product_id: 'product-wrong', insurer_org_id: 'org-broker', product_code: 'X', product_name: '错误主体', coverage: ['OTHER'], terms_version: 'X', effective_from: iso(), effective_to: iso(1000), document_ref: 'X', operator_id: 'admin' }), (error) => error.code === 'ORGANIZATION_ROLE_MISMATCH');
});

test('service plans preserve entitlement terms without converting them into insurance coverage', () => {
  const { service } = setup();
  const plan = service.registerServicePlan('demo', { plan_id: 'plan-maintenance-01', provider_org_id: 'org-oem', plan_type: 'MAINTENANCE_PACKAGE', asset_ids: ['asset-d1-01'], valid_from: iso(-1000), valid_until: iso(86400_000), entitlements: [{ code: 'ANNUAL_INSPECTION', limit_count: 1 }], verification_state: 'DECLARED', document_ref: 'simulation://plan/1', operator_id: 'admin' });
  assert.equal(plan.plan_type, 'MAINTENANCE_PACKAGE');
  assert.equal(plan.coverage_determined, undefined);
  assert.equal(service.assetDossier('demo', 'asset-d1-01').service_plans[0].plan_id, plan.plan_id);
});


test('platform bootstrap aggregates catalog, normalized records and existing insurance boundaries in one read', () => {
  const { service } = setup();
  const result = service.platformBootstrap('demo');
  assert.equal(result.catalog.version, '0.2.0-draft.0');
  assert.equal(result.assets[0].asset_id, 'asset-d1-01');
  assert.equal(result.overview.database, null);
  assert.equal(result.providers[0].live_connection, false);
  assert.deepEqual(result.policies, []);
  assert.equal(result.simulation, true);
});
