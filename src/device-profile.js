import { ACTIONS, HttpError, assertDevice, digest } from './contract.js';

export const PROFILE_VERSION = '1.0.0-draft';
export const PROFILE_PATH = '/etc/ousif/device-profile.json';
export const PROFILE_MEDIA_TYPE = 'application/ousif-device-profile+json';

const COMMON_PARAMETERS = [
  { key: 'endpoint', label: '接入端点', type: 'string', required: true, default: 'sim://device-01', description: '公开环境仅执行模拟连接，不访问该地址' },
  { key: 'transport', label: '传输协议', type: 'enum', required: true, default: 'MQTT5', options: ['MQTT5', 'HTTP_JSON', 'ROS2', 'VDA5050', 'VENDOR_SDK'] },
  { key: 'heartbeat_ms', label: '心跳周期（ms）', type: 'number', required: true, default: 1000 },
  { key: 'clock_source', label: '时钟来源', type: 'enum', required: true, default: 'MONOTONIC_WITH_CACHED_UTC', options: ['MONOTONIC_WITH_CACHED_UTC', 'NTP', 'PTP', 'GNSS'] },
  { key: 'local_safety', label: '本地安全面已启用', type: 'boolean', required: true, default: true },
  { key: 'offline_policy', label: '离线策略', type: 'enum', required: true, default: 'PREDEFINED_SAFE_STATE', options: ['PREDEFINED_SAFE_STATE', 'CACHE_ONLY', 'READ_ONLY'] },
  { key: 'auth_mode', label: '身份模式', type: 'enum', required: true, default: 'SIMULATED', options: ['SIMULATED', 'MTLS_IDEVID', 'MTLS_LDEVID'] },
];

const TYPE_DEFAULTS = {
  UAV: { label: '无人机', actions: ['status.query', 'patrol.start', 'inspection.start', 'delivery.start', 'scene.inspect', 'safety.stop'], roles: ['AERIAL', 'CARRIER', 'OBSERVER'] },
  UGV: { label: '无人车', actions: ['status.query', 'patrol.start', 'inspection.start', 'delivery.start', 'safety.stop'], roles: ['GROUND', 'CARRIER', 'OBSERVER'] },
  ROBOT_DOG: { label: '机器狗', actions: ['status.query', 'inspection.start', 'zone.set', 'performance.jump', 'performance.backflip', 'performance.forward', 'performance.backward', 'performance.circle', 'robot.stand', 'robot.lie', 'robot.stop', 'safety.stop'], roles: ['GROUND', 'PERFORMER', 'OBSERVER'] },
  ROBOT: { label: '具身机器人', actions: ['status.query', 'scene.inspect', 'guide.start', 'guide.pause', 'guide.resume', 'guide.stop', 'speech.play', 'pose.perform', 'safety.stop'], roles: ['GUIDE', 'COMMANDER', 'OBSERVER'] },
  SERVICE_ROBOT: { label: '服务机器人', actions: ['status.query', 'delivery.start', 'guide.start', 'guide.pause', 'guide.resume', 'guide.stop', 'speech.play', 'safety.stop'], roles: ['GUIDE', 'CARRIER', 'OBSERVER'] },
  USV: { label: '无人船', actions: ['status.query', 'patrol.start', 'inspection.start', 'delivery.start', 'safety.stop'], roles: ['GROUND', 'CARRIER', 'OBSERVER'] },
  UUV: { label: '潜航器／水下机器人', actions: ['status.query', 'inspection.start', 'safety.stop'], roles: ['OBSERVER'] },
  INDOOR_ROBOT: { label: '室内机器人', actions: ['status.query', 'inspection.start', 'delivery.start', 'guide.start', 'guide.pause', 'guide.resume', 'guide.stop', 'speech.play', 'safety.stop'], roles: ['GROUND', 'GUIDE', 'CARRIER', 'OBSERVER'] },
  INFRA: { label: '自动机场／协同设施', actions: ['status.query', 'scene.inspect', 'safety.stop'], roles: ['OBSERVER'] },
};

const EXTRA_PARAMETERS = {
  UAV: [{ key: 'max_payload_kg', label: '最大载荷（kg）', type: 'number', required: false }],
  UGV: [{ key: 'max_payload_kg', label: '最大载荷（kg）', type: 'number', required: false }],
  ROBOT_DOG: [{ key: 'max_speed_m_s', label: '最大安全速度（m/s）', type: 'number', required: false }],
  ROBOT: [{ key: 'max_speed_m_s', label: '最大安全速度（m/s）', type: 'number', required: false }],
  SERVICE_ROBOT: [{ key: 'max_payload_kg', label: '最大载荷（kg）', type: 'number', required: false }],
  USV: [{ key: 'max_payload_kg', label: '最大载荷（kg）', type: 'number', required: false }],
  UUV: [{ key: 'max_depth_m', label: '最大安全深度（m）', type: 'number', required: true }],
  INDOOR_ROBOT: [{ key: 'max_speed_m_s', label: '最大安全速度（m/s）', type: 'number', required: false }],
  INFRA: [{ key: 'channel_count', label: '联动通道数', type: 'number', required: false }],
};

export const BUILTIN_DEVICE_TYPES = Object.entries(TYPE_DEFAULTS).map(([deviceClass, definition]) => ({
  type_id: `ousif.${deviceClass.toLowerCase().replaceAll('_', '-')}`,
  label: definition.label,
  device_class: deviceClass,
  profile_id: `ousif.${deviceClass.toLowerCase().replaceAll('_', '-')}`,
  adapter_id: 'ousif-simulator',
  actions: definition.actions,
  roles: definition.roles,
  parameters: [...COMMON_PARAMETERS, ...(EXTRA_PARAMETERS[deviceClass] || [])].map((parameter) => ({ ...parameter })),
  custom: false,
}));

export const SCENE_CATALOG = [
  { id: 'S1', name: '城市巡防', participants: ['sim-dji-m30-01', 'sim-ugv-01', 'sim-dock-01'], roles: [
    { id: 'AERIAL', label: '空中巡查', probe_action: 'patrol.start', device_types: ['UAV'] },
    { id: 'GROUND', label: '地面核查', probe_action: 'inspection.start', device_types: ['UGV', 'ROBOT_DOG', 'USV', 'INDOOR_ROBOT'] },
    { id: 'OBSERVER', label: '状态观测', probe_action: 'status.query', device_types: ['*'] },
  ] },
  { id: 'S2', name: '物流配送', participants: ['sim-meituan-delivery-01', 'sim-ugv-01'], roles: [
    { id: 'CARRIER', label: '运输执行', probe_action: 'delivery.start', device_types: ['UAV', 'UGV', 'SERVICE_ROBOT', 'USV', 'INDOOR_ROBOT'] },
    { id: 'OBSERVER', label: '交接观测', probe_action: 'status.query', device_types: ['*'] },
  ] },
  { id: 'S3', name: '文旅服务', participants: ['sim-agibot-x2-01', 'sim-ugv-01'], roles: [
    { id: 'GUIDE', label: '导览服务', probe_action: 'guide.start', device_types: ['ROBOT', 'SERVICE_ROBOT', 'INDOOR_ROBOT'] },
    { id: 'GROUND', label: '园区巡查', probe_action: 'inspection.start', device_types: ['UGV', 'ROBOT_DOG', 'USV', 'INDOOR_ROBOT'] },
    { id: 'OBSERVER', label: '状态观测', probe_action: 'status.query', device_types: ['*'] },
  ] },
  { id: 'S4', name: '马戏表演', participants: ['sim-agibot-x2-01', 'sim-agibot-d1-ultra-01'], roles: [
    { id: 'COMMANDER', label: '指挥者', probe_action: 'scene.inspect', device_types: ['ROBOT'] },
    { id: 'PERFORMER', label: '表演者', probe_action: 'zone.set', device_types: ['ROBOT_DOG'] },
    { id: 'OBSERVER', label: '节目观测', probe_action: 'status.query', device_types: ['*'] },
  ] },
];

export const ONBOARDING_DISCOVERY = {
  profile_path: PROFILE_PATH,
  trust_directory: '/etc/ousif/trust/',
  cache_directory: '/var/lib/ousif/',
  logical_uri: 'ousif://local/device-profile.json',
  note: 'POSIX 路径为推荐映射；其他操作系统通过逻辑 URI 映射到等效受控位置。',
};

const FORBIDDEN_KEY = /(?:password|passwd|secret|token|private.?key|credential)/i;
const PARAMETER_TYPES = new Set(['string', 'number', 'boolean', 'enum']);

export function validateParameterDefinition(parameter) {
  if (!parameter || !/^[a-z][a-z0-9_]{1,63}$/.test(parameter.key || '') || FORBIDDEN_KEY.test(parameter.key)) {
    throw new HttpError(400, 'INVALID_PARAMETER_DEFINITION', '参数键必须为小写 snake_case，且不得包含口令、令牌或私钥');
  }
  if (!parameter.label || !PARAMETER_TYPES.has(parameter.type) || typeof parameter.required !== 'boolean') {
    throw new HttpError(400, 'INVALID_PARAMETER_DEFINITION', `参数 ${parameter.key} 缺少标签、类型或必选标识`);
  }
  if (parameter.type === 'enum' && (!Array.isArray(parameter.options) || parameter.options.length === 0)) {
    throw new HttpError(400, 'INVALID_PARAMETER_DEFINITION', `枚举参数 ${parameter.key} 必须声明 options`);
  }
  return parameter;
}

export function validateParameters(type, values) {
  const input = values || {};
  const allowed = new Set(type.parameters.map((parameter) => parameter.key));
  const errors = [];
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) errors.push(`未声明参数：${key}`);
    if (FORBIDDEN_KEY.test(key)) errors.push(`凭据不得进入 Profile：${key}`);
  }
  for (const parameter of type.parameters) {
    validateParameterDefinition(parameter);
    const value = input[keyName(parameter)];
    if (parameter.required && (value === undefined || value === null || value === '')) {
      errors.push(`缺少必选参数：${parameter.key}`);
      continue;
    }
    if (value === undefined || value === null || value === '') continue;
    if (parameter.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) errors.push(`${parameter.key} 必须为有限数值`);
    if (parameter.type === 'boolean' && typeof value !== 'boolean') errors.push(`${parameter.key} 必须为布尔值`);
    if (['string', 'enum'].includes(parameter.type) && (typeof value !== 'string' || value.length > 512)) errors.push(`${parameter.key} 必须为不超过 512 字符的字符串`);
    if (parameter.type === 'enum' && !parameter.options.includes(value)) errors.push(`${parameter.key} 不在允许枚举中`);
  }
  if (errors.length) throw new HttpError(400, 'INVALID_PROFILE_PARAMETERS', 'Profile 参数校验失败', { errors });
  return true;
}

function keyName(parameter) { return parameter.key; }

export function validateDeviceProfile(profile) {
  const errors = [];
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new HttpError(400, 'INVALID_DEVICE_PROFILE', 'Profile 必须是 JSON 对象');
  if (profile.profile_version !== PROFILE_VERSION) errors.push(`profile_version 必须为 ${PROFILE_VERSION}`);
  if (!profile.profile_id || !profile.device?.device_id || !profile.device?.device_type) errors.push('缺少 profile_id 或设备身份');
  if (profile.spec_version !== '1.0') errors.push('spec_version 必须为 1.0');
  if (!Array.isArray(profile.capabilities?.actions) || profile.capabilities.actions.length === 0) errors.push('至少声明一个标准动作');
  for (const action of profile.capabilities?.actions || []) if (!ACTIONS.has(action)) errors.push(`未知标准动作：${action}`);
  if (!profile.interfaces?.adapter_id || !profile.interfaces?.endpoint) errors.push('缺少适配器或接入端点');
  if (profile.safety?.local_safety !== true || !profile.safety?.minimal_risk_state) errors.push('必须声明本地安全面和最小风险状态');
  if (profile.security?.profile_signature !== 'UNSIGNED_SIMULATION' || profile.security?.trust_state !== 'SIMULATED_UNTRUSTED') errors.push('公开实现只允许未签名模拟 Profile');
  if (errors.length) throw new HttpError(400, 'INVALID_DEVICE_PROFILE', 'Profile 结构校验失败', { errors });
  return true;
}

export function buildDeviceProfile(type, input) {
  assertDevice(input.device_id);
  if (!input.name?.trim()) throw new HttpError(400, 'MISSING_DEVICE_NAME', '设备名称为必填项');
  const parameters = Object.fromEntries(type.parameters.map((parameter) => [parameter.key, input.parameters?.[parameter.key] ?? parameter.default]).filter(([, value]) => value !== undefined));
  validateParameters(type, parameters);
  const performance = Object.fromEntries(Object.entries(parameters).filter(([key, value]) => typeof value === 'number' && key !== 'heartbeat_ms'));
  return {
    profile_version: PROFILE_VERSION,
    profile_id: type.profile_id,
    media_type: PROFILE_MEDIA_TYPE,
    spec_version: '1.0',
    device: {
      device_id: input.device_id, name: input.name.trim(), device_type: type.device_class,
      vendor: input.vendor?.trim() || 'UNSPECIFIED', model: input.model?.trim() || 'UNSPECIFIED',
      serial_ref: input.serial_ref?.trim() || null, firmware_version: input.firmware_version?.trim() || 'UNSPECIFIED',
    },
    capabilities: {
      level: 'Level 1', actions: [...type.actions],
      properties: ['health', 'availability_state', 'clock_quality'],
      events: ['self_check', 'fault', 'availability_state'],
    },
    performance,
    interfaces: {
      adapter_id: type.adapter_id, endpoint: parameters.endpoint, transport: parameters.transport,
      heartbeat_ms: parameters.heartbeat_ms, clock_source: parameters.clock_source,
    },
    collaboration: { roles: [...type.roles], lease_required: true, time_sync_required: true },
    safety: {
      local_safety: parameters.local_safety, offline_policy: parameters.offline_policy,
      minimal_risk_state: 'DEVICE_DEFINED_SAFE_STATE', software_stop_not_estop: true,
    },
    security: {
      identity_mode: parameters.auth_mode, data_level: 'L1',
      profile_signature: 'UNSIGNED_SIMULATION', trust_state: 'SIMULATED_UNTRUSTED',
      credential_fields_allowed: false,
    },
  };
}

export function profileDigest(profile) { return digest(profile); }

export function customDeviceType(input) {
  if (!/^custom\.[a-z][a-z0-9_]{1,48}$/.test(input.type_id || '')) throw new HttpError(400, 'INVALID_DEVICE_TYPE', '自定义类型 ID 必须为 custom. 开头的小写标识');
  if (!/^[A-Z][A-Z_]{1,31}$/.test(input.device_class || '') || !input.label?.trim()) throw new HttpError(400, 'INVALID_DEVICE_TYPE', '设备种类和中文名称为必填项');
  const actions = Array.isArray(input.actions) ? [...new Set(input.actions)] : [];
  if (!actions.length || actions.some((action) => !ACTIONS.has(action))) throw new HttpError(400, 'INVALID_DEVICE_TYPE', '自定义类型必须声明已知标准动作');
  const allowedRoles = new Set(SCENE_CATALOG.flatMap((scene) => scene.roles.map((role) => role.id)));
  const roles = Array.isArray(input.roles) ? [...new Set(input.roles)] : [];
  if (!roles.length || roles.some((role) => !allowedRoles.has(role))) throw new HttpError(400, 'INVALID_DEVICE_TYPE', '协同角色无效');
  const extensions = (input.parameters || []).map(validateParameterDefinition);
  const extensionKeys = new Set();
  for (const parameter of extensions) {
    if (extensionKeys.has(parameter.key) || COMMON_PARAMETERS.some((item) => item.key === parameter.key)) throw new HttpError(409, 'DUPLICATE_PARAMETER', `参数重复：${parameter.key}`);
    extensionKeys.add(parameter.key);
  }
  return {
    type_id: input.type_id, label: input.label.trim(), device_class: input.device_class,
    profile_id: input.type_id, adapter_id: 'ousif-simulator', actions, roles,
    parameters: [...COMMON_PARAMETERS.map((parameter) => ({ ...parameter })), ...extensions], custom: true,
  };
}
