import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.PORT = '0';
process.env.OUSIF_DB = ':memory:';
process.env.OUSIF_RATE_LIMIT = '1000';
const { server, service } = await import('../src/server.js');
if (!server.listening) await once(server, 'listening');
const root = `http://127.0.0.1:${server.address().port}/connector/v1`;
async function request(tenant, route, method = 'GET', input) {
  const response = await fetch(`${root}/${tenant}${route}`, { method, headers: { 'Content-Type': 'application/json' }, body: input === undefined ? undefined : JSON.stringify(input) });
  const body = await response.json();
  return { status: response.status, body };
}

test('risk and simulated insurance HTTP APIs persist a complete evidence workflow', async (t) => {
  t.after(async () => {
    service.close();
    await new Promise((resolve) => server.close(resolve));
    service.store.close();
  });
  const catalog = await request('demo', '/risk/catalog');
  assert.equal(catalog.status, 200);
  assert.equal(catalog.body.data.automatic_claim_decision, false);
  const timestamp = Date.now();
  const input = { event_id: 'risk-http-001', event_type: 'NEAR_MISS', occurred_at: new Date(timestamp - 1000).toISOString(), device_id: 'sim-ugv-01', operator_id: 'operator.http', operator_role: 'SAFETY_OFFICER', source: 'SIMULATOR', severity: 3, exposure: 0.2, vulnerability: 0.3, uncertainty: 0.1, description: 'HTTP 模拟风险事件', evidence: [{ evidence_id: 'evidence-http-001', evidence_type: 'SIMULATED_OPERATOR_REPORT', digest: 'b'.repeat(64) }] };
  assert.equal((await request('demo', '/risk/events', 'POST', { ...input, device_id: 'missing-device' })).status, 404);
  const event = await request('demo', '/risk/events', 'POST', input);
  assert.equal(event.status, 200);
  assert.equal(event.body.data.device_id, 'sim-ugv-01');
  const assessment = await request('demo', '/risk/events/risk-http-001/assess', 'POST', { operator_id: 'operator.http' });
  assert.equal(assessment.body.data.requires_human_review, true);
  const mitigation = await request('demo', '/risk/mitigations', 'POST', { event_id: 'risk-http-001', action_type: 'CHECK_DEVICE', operator_id: 'operator.http', operator_role: 'MAINTAINER', due_at: new Date(timestamp + 3600_000).toISOString() });
  const actionId = mitigation.body.data.action_id;
  const completed = await request('demo', `/risk/mitigations/${actionId}/complete`, 'POST', { completed_by: 'operator.http', result: '模拟完成核查', evidence_id: 'mitigation-http-evidence' });
  assert.equal(completed.body.data.state, 'COMPLETED');
  const policy = await request('demo', '/insurance/policies', 'POST', { policy_id: 'SIM-POLICY-HTTP', insurer_id: 'SIM-INSURER-01', product: '模拟风险减量条款', effective_from: new Date(timestamp - 3600_000).toISOString(), effective_to: new Date(timestamp + 3600_000).toISOString(), coverage: ['NEAR_MISS'], device_ids: ['sim-ugv-01'], terms_version: 'SIM-1', jurisdiction: 'SIMULATION_ONLY', document_ref: 'simulation://policy/http', operator_id: 'operator.http' });
  assert.equal(policy.body.data.verification_state, 'SIMULATED_UNVERIFIED');
  const coverage = await request('demo', '/insurance/coverage/check', 'POST', { policy_id: 'SIM-POLICY-HTTP', event_id: 'risk-http-001', device_id: 'sim-ugv-01', operator_id: 'operator.http' });
  assert.equal(coverage.body.data.eligible_for_review, true);
  assert.equal(coverage.body.data.coverage_determined, false);
  const claim = await request('demo', '/insurance/claims', 'POST', { policy_id: 'SIM-POLICY-HTTP', event_ids: ['risk-http-001'], claimant_operator_id: 'operator.http' });
  const submitted = await request('demo', `/insurance/claims/${claim.body.data.claim_id}/submit`, 'POST', { operator_id: 'operator.http' });
  assert.equal(submitted.body.data.submission_receipt.state, 'RECEIVED_SIMULATED');
  assert.equal(submitted.body.data.status, 'PENDING_INSURER_REVIEW');
  assert.equal(submitted.body.data.live_insurer_connection, false);
  assert.equal((await request('other', '/risk/events')).body.data.length, 0);
  assert.equal((await request('demo', '/risk/events')).body.data.length, 1);
  const audit = await request('demo', '/audit');
  for (const type of ['RISK_EVENT_RECORDED', 'RISK_ASSESSED', 'MITIGATION_COMPLETED', 'COVERAGE_PRECHECK', 'CLAIM_SUBMITTED_SIMULATED']) assert.ok(audit.body.data.some((item) => item.event_type === type));
  const providers = await request('demo', '/insurance/providers');
  assert.equal(providers.body.data[0].insurer_id, 'SIM-INSURER-01');
  assert.equal(providers.body.data[0].live_connection, false);
});
