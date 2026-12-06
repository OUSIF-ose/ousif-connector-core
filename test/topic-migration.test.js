import test from 'node:test';
import assert from 'node:assert/strict';
import { mapLegacyTopicToBlueprint, parseLegacyTopic } from '../src/topic-migration.js';

const mapping = {
  cr: 'CR-012', mapping_version: '0.1.0-draft.0', status: 'REVIEW_CANDIDATE',
  registry_rule: { registration_status: 'ACTIVE', profile_required: true },
  channel_map: {
    telemetry: { resolution: 'ACCEPT', envelope_message_type: 'TELEMETRY', target_message_type: 'telemetry', directions: ['up'], route_mode: 'READ_ONLY' },
    commands: { resolution: 'ACCEPT', envelope_message_type: 'COMMAND', target_message_type: 'command', directions: ['down'], route_mode: 'CONTROL_PREVIEW' },
    requests: { resolution: 'REJECT', error: 'CHANNEL_PROFILE_REQUIRED' },
    drc: { resolution: 'REJECT', error: 'DRC_SEPARATE_PROFILE_REQUIRED' },
  },
  preservation: { fields: ['spec_version', 'message_type', 'message_id', 'transaction_id', 'correlation_id', 'source', 'target', 'sequence', 'occurred_at', 'sent_at', 'expires_at', 'state_version', 'auth_context', 'trace_id', 'payload', 'signature'] },
  control_policy: { publication_allowed: false, dual_write: 'FORBIDDEN', execution_idempotency: 'DOWNSTREAM_LEDGER_REQUIRED' },
};

const makeInput = () => ({
  topic: 'ousif/v1/city_demo/device-001/telemetry/up',
  device: {
    device_id: 'device-001', tenant_id: 'city_demo', device_type: 'uav', profile_device_type: 'uav',
    registration_status: 'ACTIVE', profile_id: 'UAV-P1', profile_version: '1.0.0', spec_versions: ['1.0'],
  },
  envelope: {
    spec_version: '1.0', message_type: 'TELEMETRY', message_id: 'message-0001', transaction_id: 'telemetry-0001', correlation_id: null,
    source: { id: 'device-001', tenant_id: 'city_demo', kind: 'device' },
    target: { id: 'connector', tenant_id: 'city_demo', kind: 'platform' },
    sequence: 7, occurred_at: '2026-12-06T00:00:00.000Z', sent_at: '2026-12-06T00:00:00.020Z', expires_at: '2026-12-06T00:01:00.000Z',
    state_version: 3, auth_context: { subject: 'device-001' }, trace_id: 'trace-0001', payload: { battery_percent: 90 }, signature: null,
  },
  mapping,
  now: Date.parse('2026-12-06T00:00:00.000Z'),
});

const makeCommand = () => {
  const input = makeInput();
  input.topic = 'ousif/v1/city_demo/device-001/commands/down';
  input.envelope.message_type = 'COMMAND';
  input.envelope.source = { id: 'operator-01', tenant_id: 'city_demo', kind: 'operator' };
  input.envelope.target = { id: 'device-001', tenant_id: 'city_demo', kind: 'device' };
  return input;
};

test('CR-012 maps a valid telemetry topic without side effects', () => {
  const input = makeInput();
  const original = structuredClone(input.envelope);
  const result = mapLegacyTopicToBlueprint(input);
  assert.equal(result.target_topic, 'ousif/city_demo/uav/device-001/telemetry/up');
  assert.equal(result.route_mode, 'READ_ONLY');
  assert.equal(result.publication_allowed, false);
  assert.deepEqual(result.envelope, original);
  assert.deepEqual(input.envelope, original);
});

test('CR-012 maps a valid command as a control preview only', () => {
  const result = mapLegacyTopicToBlueprint(makeCommand());
  assert.equal(result.target_topic, 'ousif/city_demo/uav/device-001/command/down');
  assert.equal(result.route_mode, 'CONTROL_PREVIEW');
  assert.equal(result.execution_idempotency, 'DOWNSTREAM_LEDGER_REQUIRED');
});

test('CR-012 output and digest are deterministic across repeated previews', () => {
  const input = makeInput();
  const first = mapLegacyTopicToBlueprint(input);
  const second = mapLegacyTopicToBlueprint(input);
  assert.deepEqual(first, second);
  assert.equal(first.envelope_digest, second.envelope_digest);
  assert.notEqual(mapLegacyTopicToBlueprint({ ...input, mapping: { ...mapping, mapping_version: '0.1.0-draft.1' } }).mapping_digest, first.mapping_digest);
});

const negativeCases = [
  ['wildcard', 'WILDCARD_FORBIDDEN', (input) => { input.topic = 'ousif/v1/city_demo/device-001/+/up'; }],
  ['wrong source pattern', 'SOURCE_PATTERN_MISMATCH', (input) => { input.topic = 'ousif/city_demo/uav/device-001/telemetry/up'; }],
  ['tenant mismatch', 'TENANT_MISMATCH', (input) => { input.topic = 'ousif/v1/other_demo/device-001/telemetry/up'; }],
  ['device mismatch', 'DEVICE_MISMATCH', (input) => { input.topic = 'ousif/v1/city_demo/device-002/telemetry/up'; }],
  ['direction mismatch', 'DIRECTION_NOT_ALLOWED', (input) => { input.topic = 'ousif/v1/city_demo/device-001/telemetry/down'; }],
  ['message type mismatch', 'MESSAGE_TYPE_MISMATCH', (input) => { input.envelope.message_type = 'EVENT'; }],
  ['endpoint mismatch', 'ENDPOINT_DEVICE_MISMATCH', (input) => { input.envelope.source.id = 'device-002'; }],
  ['missing spec version', 'MISSING_ENVELOPE_FIELD', (input) => { delete input.envelope.spec_version; }],
  ['unsupported spec version', 'UNSUPPORTED_SPEC_VERSION', (input) => { input.envelope.spec_version = '2.0'; }],
  ['unregistered channel', 'UNREGISTERED_CHANNEL', (input) => { input.topic = 'ousif/v1/city_demo/device-001/unknown/up'; }],
  ['requests need a profile', 'CHANNEL_PROFILE_REQUIRED', (input) => { input.topic = 'ousif/v1/city_demo/device-001/requests/up'; }],
  ['drc needs a separate profile', 'DRC_SEPARATE_PROFILE_REQUIRED', (input) => { input.topic = 'ousif/v1/city_demo/device-001/drc/down'; }],
  ['inactive device', 'DEVICE_NOT_ACTIVE', (input) => { input.device.registration_status = 'SUSPENDED'; }],
  ['profile device mismatch', 'PROFILE_DEVICE_TYPE_MISMATCH', (input) => { input.device.profile_device_type = 'ugv'; }],
  ['missing transaction', 'MISSING_ENVELOPE_FIELD', (input) => { delete input.envelope.transaction_id; }],
  ['invalid segment count', 'SOURCE_PATTERN_MISMATCH', (input) => { input.topic = 'ousif/v1/city_demo/device-001/telemetry'; }],
];

for (const [name, code, mutate] of negativeCases) {
  test(`CR-012 rejects ${name}`, () => {
    const input = makeInput();
    mutate(input);
    assert.throws(() => mapLegacyTopicToBlueprint(input), (error) => error.code === code);
  });
}

test('CR-012 rejects an expired command', () => {
  const input = makeCommand();
  input.now = Date.parse('2026-12-06T02:00:00.000Z');
  assert.throws(() => mapLegacyTopicToBlueprint(input), (error) => error.code === 'MESSAGE_EXPIRED' && error.status === 410);
});

test('CR-012 rejects control publication from the reference mapper', () => {
  const input = makeCommand();
  input.publish = true;
  assert.throws(() => mapLegacyTopicToBlueprint(input), (error) => error.code === 'CONTROL_PUBLISH_OUT_OF_SCOPE');
});

test('CR-012 parser preserves tenant, device, channel and direction', () => {
  assert.deepEqual(parseLegacyTopic('ousif/v1/city_demo/device-001/telemetry/up'), {
    tenant_id: 'city_demo', device_id: 'device-001', channel: 'telemetry', direction: 'up',
  });
});
