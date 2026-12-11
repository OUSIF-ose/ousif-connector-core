import test from 'node:test';
import assert from 'node:assert/strict';
import { INSURER, RiskReductionService, RISK_RULE } from '../src/index.js';

function setup() {
  const records = new Map();
  const audit = [];
  let timestamp = Date.parse('2026-12-06T08:00:00.000Z');
  const repository = {
    get(tenant, collection, key) { return records.get(`${tenant}/${collection}/${key}`) || null; },
    list(tenant, collection) { return [...records.entries()].filter(([key]) => key.startsWith(`${tenant}/${collection}/`)).map(([, value]) => value); },
    save(tenant, collection, key, value) { records.set(`${tenant}/${collection}/${key}`, structuredClone(value)); return value; },
    audit(...args) { audit.push(args); },
  };
  const deviceDirectory = { get(tenant, key) { return tenant === 'demo' && ['sim-d1', 'sim-x2'].includes(key) ? { device_id: key, simulation: true } : null; } };
  const service = new RiskReductionService({ repository, deviceDirectory, clock: () => timestamp });
  const eventInput = (overrides = {}) => ({ event_id: 'risk-demo-001', event_type: 'NEAR_MISS', occurred_at: new Date(timestamp - 1000).toISOString(), device_id: 'sim-d1', operator_id: 'operator.safety', operator_role: 'SAFETY_OFFICER', source: 'SIMULATOR', severity: 4, exposure: 0.5, vulnerability: 0.5, uncertainty: 0.5, description: '模拟近失事件，用于风险减量流程验证', authorization_id: 'auth-demo-01', zone: { zone_id: 'sim-zone-s4' }, evidence: [{ evidence_id: 'evidence-demo-001', evidence_type: 'SIMULATED_OPERATOR_REPORT', digest: 'a'.repeat(64) }], ...overrides });
  const policyInput = (overrides = {}) => ({ policy_id: 'SIM-POLICY-001', insurer_id: 'SIM-INSURER-01', product: '设备风险减量模拟条款', effective_from: new Date(timestamp - 3600_000).toISOString(), effective_to: new Date(timestamp + 3600_000).toISOString(), coverage: ['NEAR_MISS', 'DEVICE_FAULT'], device_ids: ['sim-d1'], terms_version: 'SIM-1.0', jurisdiction: 'SIMULATION_ONLY', document_ref: 'simulation://policy/SIM-POLICY-001', operator_id: 'operator.safety', ...overrides });
  return { service, eventInput, policyInput, records, audit, advance: (ms) => { timestamp += ms; }, now: () => timestamp };
}

test('risk events require explicit valid device, operator, role, factors and evidence metadata', () => {
  const { service, eventInput, audit } = setup();
  assert.throws(() => service.createEvent('demo', eventInput({ device_id: undefined })), (error) => error.code === 'INVALID_FIELD');
  assert.throws(() => service.createEvent('demo', eventInput({ operator_id: undefined })), (error) => error.code === 'INVALID_FIELD');
  assert.throws(() => service.createEvent('demo', eventInput({ device_id: 'unknown' })), (error) => error.code === 'DEVICE_NOT_FOUND');
  assert.throws(() => service.createEvent('demo', eventInput({ exposure: 2 })), (error) => error.code === 'INVALID_RISK_FACTOR');
  const event = service.createEvent('demo', eventInput());
  assert.equal(event.operator_id, 'operator.safety');
  assert.equal(event.device_id, 'sim-d1');
  assert.equal(event.authorization_id, 'auth-demo-01');
  assert.equal(event.evidence_type, 'SIMULATED_RISK_EVENT');
  assert.equal(service.createEvent('demo', eventInput()).duplicate, true);
  assert.throws(() => service.getEvent('other', 'risk-demo-001'), (error) => error.code === 'RISK_EVENT_NOT_FOUND');
  assert.ok(audit.some(([, eventType]) => eventType === 'RISK_EVENT_RECORDED'));
});

test('event tenant isolation and immutable identifiers are enforced', () => {
  const { service, eventInput } = setup();
  service.createEvent('demo', eventInput());
  assert.throws(() => service.getEvent('other', 'risk-demo-001'), (error) => error.code === 'RISK_EVENT_NOT_FOUND');
  assert.throws(() => service.createEvent('demo', eventInput({ event_type: 'DEVICE_FAULT' })), (error) => error.code === 'CONFLICTING_EVENT');
  assert.throws(() => service.createEvent('other', eventInput()), (error) => error.code === 'DEVICE_NOT_FOUND');
});

test('documented demo rule is reproducible and never acts as actuarial or device-control output', () => {
  const { service, eventInput } = setup();
  service.createEvent('demo', eventInput());
  const assessment = service.assess('demo', 'risk-demo-001', { operator_id: 'operator.safety' });
  assert.equal(assessment.score, 65);
  assert.equal(assessment.band, 'HIGH');
  assert.equal(assessment.rule_id, RISK_RULE.rule_id);
  assert.equal(assessment.rule_version, RISK_RULE.version);
  assert.equal(assessment.requires_human_review, true);
  assert.equal(assessment.automatic_device_control, false);
  assert.equal(assessment.actuarial_model, false);
  assert.equal(service.assess('demo', 'risk-demo-001', { operator_id: 'operator.safety' }).duplicate, true);
  assert.equal(service.getEvent('demo', 'risk-demo-001').assessment_id, assessment.assessment_id);
});

test('mitigations require assessment and retain assigned and completing operators plus evidence', () => {
  const { service, eventInput, now } = setup();
  service.createEvent('demo', eventInput());
  assert.throws(() => service.createMitigation('demo', { event_id: 'risk-demo-001', action_type: 'CHECK_DEVICE', operator_id: 'operator.maintainer', operator_role: 'MAINTAINER', due_at: new Date(now() + 3600_000).toISOString() }), (error) => error.code === 'ASSESSMENT_REQUIRED');
  service.assess('demo', 'risk-demo-001', { operator_id: 'operator.safety' });
  const mitigation = service.createMitigation('demo', { event_id: 'risk-demo-001', action_type: 'CHECK_DEVICE', operator_id: 'operator.maintainer', operator_role: 'MAINTAINER', due_at: new Date(now() + 3600_000).toISOString() });
  assert.equal(mitigation.state, 'OPEN');
  const completed = service.completeMitigation('demo', mitigation.action_id, { completed_by: 'operator.maintainer', result: '模拟完成现场检查，实机证据待补充', evidence_id: 'mitigation-evidence-001' });
  assert.equal(completed.operator_id, 'operator.maintainer');
  assert.equal(completed.completed_by, 'operator.maintainer');
  assert.equal(completed.evidence_id, 'mitigation-evidence-001');
  assert.equal(service.completeMitigation('demo', mitigation.action_id, {}).duplicate, true);
});

test('insurance provider is explicitly simulated and cannot claim automatic decisions', () => {
  const { service, policyInput } = setup();
  assert.deepEqual(service.providers(), [INSURER]);
  assert.equal(service.providers()[0].live_connection, false);
  assert.equal(service.providers()[0].automatic_claim_decision, false);
  assert.throws(() => service.createPolicy('demo', policyInput({ insurer_id: 'REAL-INSURER' })), (error) => error.code === 'UNKNOWN_SIMULATED_INSURER');
  assert.throws(() => service.createPolicy('demo', policyInput({ device_ids: ['unknown'] })), (error) => error.code === 'DEVICE_NOT_FOUND');
  const policy = service.createPolicy('demo', policyInput());
  assert.equal(policy.verification_state, 'SIMULATED_UNVERIFIED');
  assert.equal(policy.live_insurer_connection, false);
});

test('coverage prechecks distinguish expired policy, uncovered device and uncovered event type', () => {
  const { service, eventInput, policyInput } = setup();
  service.createEvent('demo', eventInput());
  assert.throws(() => service.checkCoverage('demo', { policy_id: 'MISSING', event_id: 'risk-demo-001', device_id: 'sim-d1', operator_id: 'operator.safety' }), (error) => error.code === 'POLICY_NOT_FOUND');
  service.createPolicy('demo', policyInput({ effective_from: '2026-12-06T09:00:00.000Z', effective_to: '2026-12-06T10:00:00.000Z' }));
  const expired = service.checkCoverage('demo', { policy_id: 'SIM-POLICY-001', event_id: 'risk-demo-001', device_id: 'sim-d1', operator_id: 'operator.safety' });
  assert.deepEqual(expired.reasons, ['POLICY_NOT_ACTIVE']);
  assert.equal(expired.eligible_for_review, false);
  assert.equal(expired.coverage_determined, false);
  assert.equal(expired.liability_determined, false);
  service.createPolicy('demo', policyInput({ policy_id: 'SIM-POLICY-OTHER-DEVICE', device_ids: ['sim-x2'] }));
  const wrongDevice = service.checkCoverage('demo', { policy_id: 'SIM-POLICY-OTHER-DEVICE', event_id: 'risk-demo-001', device_id: 'sim-d1', operator_id: 'operator.safety' });
  assert.deepEqual(wrongDevice.reasons, ['DEVICE_NOT_COVERED']);
  service.createPolicy('demo', policyInput({ policy_id: 'SIM-POLICY-OTHER-EVENT', coverage: ['DEVICE_FAULT'] }));
  const wrongEvent = service.checkCoverage('demo', { policy_id: 'SIM-POLICY-OTHER-EVENT', event_id: 'risk-demo-001', device_id: 'sim-d1', operator_id: 'operator.safety' });
  assert.deepEqual(wrongEvent.reasons, ['EVENT_TYPE_NOT_COVERED']);
  service.createEvent('demo', eventInput({ event_id: 'risk-x2-002', device_id: 'sim-x2' }));
  assert.throws(() => service.checkCoverage('demo', { policy_id: 'SIM-POLICY-OTHER-EVENT', event_id: 'risk-x2-002', device_id: 'sim-d1', operator_id: 'operator.safety' }), (error) => error.code === 'EVENT_DEVICE_MISMATCH');
});

test('claims need assessed events and preserve evidence manifest digest', () => {
  const { service, eventInput, policyInput } = setup();
  service.createEvent('demo', eventInput());
  service.createPolicy('demo', policyInput());
  assert.throws(() => service.createClaim('demo', { policy_id: 'SIM-POLICY-001', event_ids: ['risk-demo-001'], claimant_operator_id: 'operator.safety' }), (error) => error.code === 'ASSESSMENT_REQUIRED');
  service.assess('demo', 'risk-demo-001', { operator_id: 'operator.safety' });
  const claim = service.createClaim('demo', { policy_id: 'SIM-POLICY-001', event_ids: ['risk-demo-001'], claimant_operator_id: 'operator.safety' });
  assert.equal(claim.status, 'DRAFT');
  assert.equal(claim.evidence_manifest_digest.length, 64);
  assert.equal(claim.external_ref, null);
  assert.throws(() => service.submitClaim('other', claim.claim_id, { operator_id: 'operator.safety' }), (error) => error.code === 'CLAIM_NOT_FOUND');
});

test('eligible submission is only a simulated receipt awaiting human review and is idempotent', () => {
  const { service, eventInput, policyInput } = setup();
  service.createEvent('demo', eventInput());
  service.assess('demo', 'risk-demo-001', { operator_id: 'operator.safety' });
  service.createPolicy('demo', policyInput());
  const claim = service.createClaim('demo', { policy_id: 'SIM-POLICY-001', event_ids: ['risk-demo-001'], claimant_operator_id: 'operator.safety' });
  assert.throws(() => service.submitClaim('demo', claim.claim_id, { operator_id: 'operator.other' }), (error) => error.code === 'CLAIM_OPERATOR_MISMATCH');
  const submitted = service.submitClaim('demo', claim.claim_id, { operator_id: 'operator.safety' });
  assert.equal(submitted.submission_receipt.state, 'RECEIVED_SIMULATED');
  assert.equal(submitted.status, 'PENDING_INSURER_REVIEW');
  assert.equal(submitted.insurer_decision, 'PENDING_HUMAN_REVIEW');
  assert.equal(submitted.live_insurer_connection, false);
  assert.equal(service.submitClaim('demo', claim.claim_id, { operator_id: 'operator.safety' }).duplicate, true);
});

test('ineligible events cannot be submitted as insurer-approved or insurer-received claims', () => {
  const { service, eventInput, policyInput } = setup();
  service.createEvent('demo', eventInput());
  service.assess('demo', 'risk-demo-001', { operator_id: 'operator.safety' });
  service.createPolicy('demo', policyInput({ coverage: ['DEVICE_FAULT'] }));
  const claim = service.createClaim('demo', { policy_id: 'SIM-POLICY-001', event_ids: ['risk-demo-001'], claimant_operator_id: 'operator.safety' });
  assert.throws(() => service.submitClaim('demo', claim.claim_id, { operator_id: 'operator.safety' }), (error) => error.code === 'COVERAGE_REVIEW_NOT_ELIGIBLE' && error.details.reasons.includes('EVENT_TYPE_NOT_COVERED'));
  assert.equal(service.listClaims('demo')[0].status, 'DRAFT');
  assert.equal(service.listClaims('demo')[0].external_ref, null);
});
