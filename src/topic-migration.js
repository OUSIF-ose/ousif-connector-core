import { assertDevice, assertTenant, digest, HttpError } from './contract.js';

const fail = (code, message, status = 400) => {
  throw new HttpError(status, code, `CR-012: ${message}`);
};

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * Parse the CR-012 legacy form without guessing a protocol version or device type.
 * This function performs no I/O and never publishes a message.
 */
export function parseLegacyTopic(topic) {
  if (typeof topic !== 'string' || !topic || topic.startsWith('/') || topic.endsWith('/')) {
    fail('SOURCE_PATTERN_MISMATCH', 'source topic must be an absolute six-segment legacy topic');
  }
  if (topic.includes('+') || topic.includes('#')) fail('WILDCARD_FORBIDDEN', 'wildcards are not accepted for migration');
  const parts = topic.split('/');
  if (parts.length !== 6 || parts[0] !== 'ousif' || parts[1] !== 'v1') {
    fail('SOURCE_PATTERN_MISMATCH', 'expected ousif/v1/{tenant_id}/{device_id}/{channel}/{direction}');
  }
  const [, , tenant_id, device_id, channel, direction] = parts;
  if (parts.some((part) => !part)) fail('SOURCE_PATTERN_MISMATCH', 'empty topic segments are not accepted');
  assertTenant(tenant_id);
  assertDevice(device_id);
  if (!['up', 'down'].includes(direction)) fail('INVALID_DIRECTION', 'direction must be up or down');
  return { tenant_id, device_id, channel, direction };
}

/**
 * Produce a deterministic CR-012 routing preview and audit descriptor.
 * The envelope is cloned unchanged. No publication, signature verification,
 * device control or execution-idempotency decision is performed here.
 */
export function mapLegacyTopicToBlueprint({ topic, device, envelope, mapping, now = Date.now(), publish = false }) {
  if (!mapping || mapping.cr !== 'CR-012' || mapping.status !== 'REVIEW_CANDIDATE') {
    fail('MAPPING_REVIEW_REQUIRED', 'an explicit CR-012 review-candidate mapping is required');
  }
  if (mapping.control_policy?.publication_allowed !== false || mapping.control_policy?.dual_write !== 'FORBIDDEN') {
    fail('UNSAFE_CONTROL_POLICY', 'reference mapping must forbid publication and dual writes');
  }
  const source = parseLegacyTopic(topic);
  if (!device || typeof device !== 'object') fail('DEVICE_REGISTRATION_REQUIRED', 'a registered device is required');
  if (device.registration_status !== mapping.registry_rule.registration_status) {
    fail('DEVICE_NOT_ACTIVE', 'device registration is not ACTIVE');
  }
  if (mapping.registry_rule.profile_required && (!device.profile_id || !device.profile_version)) {
    fail('PROFILE_BINDING_REQUIRED', 'device profile and version are required');
  }
  if (device.tenant_id !== source.tenant_id) fail('TENANT_MISMATCH', 'topic and registry tenant differ');
  if (device.device_id !== source.device_id) fail('DEVICE_MISMATCH', 'topic and registry device differ');
  if (!/^[a-z][a-z0-9_]{0,31}$/.test(device.device_type || '')) fail('INVALID_DEVICE_TYPE', 'registered device_type is invalid');
  if (device.profile_device_type !== device.device_type) {
    fail('PROFILE_DEVICE_TYPE_MISMATCH', 'registry device_type does not match the resolved profile');
  }

  const rule = mapping.channel_map?.[source.channel];
  if (!rule) fail('UNREGISTERED_CHANNEL', `channel is not registered: ${source.channel}`);
  if (rule.resolution === 'REJECT') fail(rule.error, `channel requires separate treatment: ${source.channel}`);
  if (rule.resolution !== 'ACCEPT') fail('UNREGISTERED_CHANNEL', 'channel resolution is not ACCEPT');
  if (!rule.directions.includes(source.direction)) fail('DIRECTION_NOT_ALLOWED', 'channel and direction combination is not allowed');

  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    fail('INVALID_ENVELOPE', 'an OUSIF envelope object is required');
  }
  for (const field of mapping.preservation.fields) {
    if (!hasOwn(envelope, field) || envelope[field] === undefined) fail('MISSING_ENVELOPE_FIELD', `missing field: ${field}`);
  }
  for (const field of ['message_id', 'transaction_id', 'source', 'target', 'occurred_at', 'sent_at', 'expires_at', 'trace_id', 'payload']) {
    if (envelope[field] === null || envelope[field] === '') fail('MISSING_ENVELOPE_FIELD', `field must not be null: ${field}`);
  }
  if (typeof envelope.spec_version !== 'string' || !envelope.spec_version) {
    fail('MISSING_ENVELOPE_FIELD', 'spec_version is required and must not be inferred from the topic');
  }
  if (!Array.isArray(device.spec_versions) || !device.spec_versions.includes(envelope.spec_version)) {
    fail('UNSUPPORTED_SPEC_VERSION', 'envelope spec_version is not enabled for this registered device');
  }
  if (envelope.message_type !== rule.envelope_message_type) {
    fail('MESSAGE_TYPE_MISMATCH', 'topic channel and envelope message_type differ');
  }
  if (!envelope.source || !envelope.target || typeof envelope.source !== 'object' || typeof envelope.target !== 'object') {
    fail('INVALID_ENDPOINT', 'source and target endpoints are required');
  }
  if (envelope.source.tenant_id !== source.tenant_id || envelope.target.tenant_id !== source.tenant_id) {
    fail('TENANT_MISMATCH', 'topic and envelope tenant differ');
  }
  const deviceEndpoint = source.direction === 'up' ? envelope.source : envelope.target;
  if (deviceEndpoint.id !== source.device_id || deviceEndpoint.kind !== 'device') {
    fail('ENDPOINT_DEVICE_MISMATCH', 'directional device endpoint does not match the topic and registry');
  }

  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(nowMs)) fail('INVALID_MIGRATION_TIME', 'migration time is invalid');
  const expiresMs = Date.parse(envelope.expires_at);
  if (!Number.isFinite(expiresMs)) fail('INVALID_EXPIRY', 'expires_at must be an ISO 8601 timestamp');
  if (envelope.message_type === 'COMMAND' && expiresMs <= nowMs) {
    fail('MESSAGE_EXPIRED', 'expired commands must not be routed', 410);
  }
  if (publish) {
    fail(rule.route_mode === 'CONTROL_PREVIEW' ? 'CONTROL_PUBLISH_OUT_OF_SCOPE' : 'PUBLICATION_OUT_OF_SCOPE', 'the reference mapper performs no publication');
  }

  const targetTopic = `ousif/${source.tenant_id}/${device.device_type}/${source.device_id}/${rule.target_message_type}/${source.direction}`;
  const migratedEnvelope = structuredClone(envelope);
  return {
    cr: 'CR-012',
    mapping_version: mapping.mapping_version,
    mapping_digest: digest(mapping),
    source_topic: topic,
    target_topic: targetTopic,
    source_channel: source.channel,
    message_type: rule.envelope_message_type,
    direction: source.direction,
    route_mode: rule.route_mode,
    publication_allowed: false,
    envelope: migratedEnvelope,
    envelope_digest: digest(migratedEnvelope),
    preserved_fields: [...mapping.preservation.fields],
    execution_idempotency: mapping.control_policy.execution_idempotency,
  };
}
