import crypto from 'node:crypto';

export const TASK_STATES = Object.freeze([
  'CREATED', 'ACCEPTED', 'RUNNING', 'PAUSED', 'CANCELLING', 'SUCCEEDED',
  'FAILED', 'CANCELLED', 'ABORTED', 'EXPIRED', 'UNKNOWN', 'REJECTED',
]);
export const TERMINAL_STATES = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED', 'ABORTED', 'EXPIRED']);
export const DATA_LEVELS = new Set(['L0', 'L1', 'L2', 'L3']);
export const ACTIONS = new Set(['status.query', 'patrol.start', 'inspection.start', 'scene.inspect', 'delivery.start', 'guide.start', 'guide.pause', 'guide.resume', 'guide.stop', 'speech.play', 'pose.perform', 'zone.set', 'performance.jump', 'performance.backflip', 'performance.forward', 'performance.backward', 'performance.circle', 'robot.stand', 'robot.lie', 'robot.stop', 'safety.stop']);

export class HttpError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const nowIso = () => new Date().toISOString();
export const uuid = () => crypto.randomUUID();
export const newId = (prefix) => `${prefix}_${crypto.randomUUID()}`;
export const json = (value) => JSON.stringify(value ?? null);
export const parseJson = (value, fallback = null) => {
  try { return JSON.parse(value); } catch { return fallback; }
};
export const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
};
export const digest = (value) => crypto.createHash('sha256').update(canonical(value)).digest('hex');
export const assertTenant = (value) => {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(value || '')) throw new HttpError(400, 'INVALID_TENANT', 'tenant_id 格式无效');
  return value;
};
export const assertDevice = (value) => {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value || '')) throw new HttpError(400, 'INVALID_DEVICE', 'device_id 格式无效');
  return value;
};
export const assertAction = (value) => {
  if (!ACTIONS.has(value)) throw new HttpError(400, 'UNKNOWN_ACTION', `不支持的动作：${value}`, { supported: [...ACTIONS] });
  return value;
};
export const parseTime = (value, field = 'timestamp') => {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new HttpError(400, 'INVALID_TIME', `${field} 必须是带时区的 ISO 8601 时间`);
  return time;
};
export const makeEnvelope = ({ name, messageType = 'COMMAND', transactionId = uuid(), source, target, payload = {}, expiresAt, authContext = {}, sequence = 0, correlationId = null }) => {
  const sentAt = nowIso();
  return {
    spec_version: '1.0', cluster: name.startsWith('safety.') ? 'C-04' : 'C-05', cluster_version: '1.0.0',
    message_type: messageType, name, message_id: uuid(), transaction_id: transactionId,
    correlation_id: correlationId, source, target, sequence,
    occurred_at: sentAt, sent_at: sentAt,
    expires_at: expiresAt || new Date(Date.now() + 60_000).toISOString(),
    state_version: 0, precondition: null, auth_context: authContext,
    trace_id: uuid(), payload, signature: null,
  };
};
export const validateEnvelope = (envelope) => {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) throw new HttpError(400, 'INVALID_ENVELOPE', '消息信封必须是对象');
  const required = ['spec_version', 'cluster', 'cluster_version', 'message_type', 'name', 'message_id', 'transaction_id', 'source', 'target', 'occurred_at', 'sent_at', 'expires_at', 'trace_id', 'payload'];
  const missing = required.filter((key) => envelope[key] === undefined || envelope[key] === null || envelope[key] === '');
  if (missing.length) throw new HttpError(400, 'MISSING_ENVELOPE_FIELDS', '消息信封缺少必填字段', { missing });
  if (envelope.spec_version !== '1.0') throw new HttpError(400, 'UNSUPPORTED_SPEC_VERSION', '仅支持 spec_version=1.0');
  if (!Number.isInteger(envelope.sequence) || envelope.sequence < 0) throw new HttpError(400, 'INVALID_SEQUENCE', 'sequence 必须是非负整数');
  if (typeof envelope.payload !== 'object' || Array.isArray(envelope.payload)) throw new HttpError(400, 'INVALID_PAYLOAD', 'payload 必须是对象');
  if (parseTime(envelope.expires_at, 'expires_at') <= Date.now()) throw new HttpError(410, 'MESSAGE_EXPIRED', '消息已超过执行期限');
  for (const endpoint of [envelope.source, envelope.target]) {
    if (!endpoint?.id || !endpoint?.kind) throw new HttpError(400, 'INVALID_ENDPOINT', 'source/target 必须包含 id 和 kind');
    assertTenant(endpoint.tenant_id);
  }
  return envelope;
};
