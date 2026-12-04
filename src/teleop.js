import { assertDevice, assertTenant, HttpError, makeEnvelope, newId, nowIso, parseTime, uuid } from './contract.js';

const DISCRETE_ACTIONS = new Set(['robot.stand', 'robot.lie', 'robot.stop', 'safety.stop']);
const EXPIRED_SESSION_RETENTION_MS = 5 * 60_000;

const publicSession = (session) => ({
  session_id: session.session_id,
  device_id: session.device_id,
  owner: session.owner,
  state: session.state,
  simulation: true,
  live: false,
  motion_enabled: session.motion_enabled,
  heartbeat_hz: session.heartbeat_hz,
  command_ttl_ms: session.command_ttl_ms,
  session_timeout_ms: session.session_timeout_ms,
  lease_id: session.lease.lease_id,
  lease_generation: session.lease.generation,
  created_at: session.created_at,
  last_heartbeat_at: new Date(session.last_heartbeat_ms).toISOString(),
  current_command: session.current_command,
  notice: '仅生成模拟适配器指令；未连接真实机器人，软件停止不等于硬件急停。',
});

export class TeleopManager {
  constructor(store, registry) {
    this.store = store;
    this.registry = registry;
    this.sessions = new Map();
    this.expiring = new Set();
    this.sweeper = setInterval(() => { this.expireSessions().catch((error) => console.error('teleop sweep failed', error.message)); }, 100);
    this.sweeper.unref();
  }

  create(tenant, input) {
    assertTenant(tenant);
    assertDevice(input.device_id);
    const device = this.store.getDevice(tenant, input.device_id);
    if (!device) throw new HttpError(404, 'DEVICE_NOT_FOUND', '设备未注册');
    if (!device.simulation) throw new HttpError(403, 'LIVE_TELEOP_DISABLED', '真实设备远遥必须通过独立安全评审和边缘代理验收');
    if (device.gate_state !== 'OPERATION_READY') throw new HttpError(409, 'OPERATION_NOT_READY', `当前门禁状态为 ${device.gate_state}，不得建立远遥会话`);
    const adapter = this.registry.get(device.adapter_id);
    if (!adapter.supportsTeleop?.() || !adapter.manifest.teleop) throw new HttpError(400, 'TELEOP_NOT_SUPPORTED', '该设备适配器未声明受控远遥能力');
    const owner = String(input.owner || `operator-${uuid()}`).trim();
    if (!/^[A-Za-z0-9_.:@-]{2,128}$/.test(owner)) throw new HttpError(400, 'INVALID_OWNER', '远遥 owner 格式无效');
    const sessionId = newId('teleop');
    const leaseOwner = `teleop:${sessionId}`;
    const lease = this.store.getLatestLease(tenant, input.device_id);
    if (lease?.state === 'ACTIVE' && Date.parse(lease.expires_at) > Date.now()) {
      throw new HttpError(409, 'LEASE_HELD_BY_OTHER', '设备已有有效控制租约，不能建立第二个远遥会话', { lease: { lease_id: lease.lease_id, owner: lease.owner, generation: lease.generation, expires_at: lease.expires_at } });
    }
    const savedLease = this.store.saveLease({
      tenant_id: tenant, device_id: input.device_id, lease_id: newId('lease'), owner: leaseOwner,
      generation: (lease?.generation || 0) + 1, expires_at: new Date(Date.now() + 5000).toISOString(),
      scopes: [...DISCRETE_ACTIONS, 'teleop.velocity'],
    });
    const policy = adapter.manifest.teleop;
    const session = {
      session_id: sessionId, tenant_id: tenant, device_id: input.device_id, owner, lease_owner: leaseOwner,
      adapter, lease: savedLease, state: 'READY', motion_enabled: false, simulation: true,
      heartbeat_hz: policy.heartbeat_hz, command_ttl_ms: policy.command_ttl_ms,
      session_timeout_ms: policy.session_timeout_ms, created_at: nowIso(),
      last_heartbeat_ms: Date.now(), last_sequence: 0, current_command: null,
    };
    session.current_command = adapter.buildTeleopCommand({ sequence: 0, linear_x_m_s: 0, angular_z_rad_s: 0 });
    this.sessions.set(sessionId, session);
    this.store.audit(tenant, 'TELEOP_SESSION_CREATED', input.device_id, null, {
      session_id: sessionId, owner, lease_id: savedLease.lease_id, lease_generation: savedLease.generation,
      heartbeat_hz: policy.heartbeat_hz, command_ttl_ms: policy.command_ttl_ms, simulation: true,
    });
    return publicSession(session);
  }

  requireActive(tenant, sessionId) {
    assertTenant(tenant);
    const session = this.sessions.get(sessionId);
    if (!session || session.tenant_id !== tenant) throw new HttpError(404, 'TELEOP_SESSION_NOT_FOUND', '远遥会话不存在或已释放');
    if (session.state === 'EXPIRED') throw new HttpError(410, 'TELEOP_SESSION_EXPIRED', '远遥会话已超时，运动资源已释放；请重新建立会话');
    if (Date.now() - session.last_heartbeat_ms > session.session_timeout_ms) {
      return this.expire(session).then(() => {
        throw new HttpError(410, 'TELEOP_SESSION_EXPIRED', '远遥会话已超时，已生成零速度停止指令并释放租约');
      });
    }
    return session;
  }

  async heartbeat(tenant, sessionId, input) {
    const session = await this.requireActive(tenant, sessionId);
    const sequence = input.sequence;
    if (!Number.isSafeInteger(sequence) || sequence <= session.last_sequence) {
      throw new HttpError(409, 'NON_MONOTONIC_SEQUENCE', '心跳 sequence 必须是严格递增的安全整数', { last_sequence: session.last_sequence });
    }
    if (input.client_sent_at) parseTime(input.client_sent_at, 'client_sent_at');
    const command = input.command || {};
    const linear = command.linear_x_m_s;
    const angular = command.angular_z_rad_s;
    if ((linear !== 0 || angular !== 0) && !session.motion_enabled) {
      throw new HttpError(409, 'MOTION_NOT_ENABLED', '请先执行 robot.stand；停止、趴下或安全停止后必须重新确认站立');
    }
    let adapterCommand;
    try {
      adapterCommand = session.adapter.buildTeleopCommand({
        sequence, linear_x_m_s: linear, angular_z_rad_s: angular,
        lateral_y_m_s: command.lateral_y_m_s || 0,
      });
    } catch (error) {
      throw new HttpError(400, 'INVALID_TELEOP_COMMAND', error.message);
    }
    const currentLease = this.store.getLease(tenant, session.device_id);
    if (!currentLease || currentLease.lease_id !== session.lease.lease_id || currentLease.generation !== session.lease.generation || currentLease.owner !== session.lease_owner) {
      session.motion_enabled = false;
      throw new HttpError(409, 'STALE_TELEOP_LEASE', '远遥租约已变化，运动会话失效');
    }
    session.lease = this.store.saveLease({ ...currentLease, expires_at: new Date(Date.now() + 5000).toISOString() });
    session.last_sequence = sequence;
    session.last_heartbeat_ms = Date.now();
    session.current_command = adapterCommand;
    session.state = linear === 0 && angular === 0 ? 'READY' : 'ACTIVE';
    return {
      session_id: sessionId, sequence, state: session.state, simulation: true,
      received_at: nowIso(), expires_at: new Date(Date.now() + session.command_ttl_ms).toISOString(),
      session_expires_at: new Date(session.last_heartbeat_ms + session.session_timeout_ms).toISOString(),
      adapter_command: adapterCommand,
    };
  }

  async action(tenant, sessionId, input) {
    const session = await this.requireActive(tenant, sessionId);
    if (!DISCRETE_ACTIONS.has(input.action) || !session.adapter.supports(input.action)) {
      throw new HttpError(400, 'ACTION_NOT_SUPPORTED', '远遥会话仅支持已声明的站立、趴下、停止和安全停止动作');
    }
    const acceptance = await this.executeAction(session, input.action, 'operator-action');
    if (input.action === 'robot.stand') {
      session.motion_enabled = true;
      session.state = 'STANDING';
    } else {
      session.motion_enabled = false;
      session.state = 'STOPPED';
      session.current_command = session.adapter.buildTeleopCommand({ sequence: session.last_sequence, linear_x_m_s: 0, angular_z_rad_s: 0 });
    }
    return { session: publicSession(session), acceptance, hardware_estop: false };
  }

  async executeAction(session, action, reason) {
    const transactionId = uuid();
    const envelope = makeEnvelope({
      name: action, transactionId,
      source: { id: session.lease_owner, tenant_id: session.tenant_id, kind: 'teleop-session' },
      target: { id: session.device_id, tenant_id: session.tenant_id, kind: 'device' },
      payload: { session_id: session.session_id, reason }, expiresAt: new Date(Date.now() + 1000).toISOString(),
      authContext: { subject: session.lease_owner, lease_id: session.lease.lease_id, lease_generation: session.lease.generation, scopes: session.lease.scopes },
    });
    const acceptance = await session.adapter.dispatch(envelope);
    if (!acceptance?.accepted) throw new HttpError(502, 'ADAPTER_REJECTED', '适配器未受理远遥动作', acceptance);
    this.store.audit(session.tenant_id, action === 'safety.stop' ? 'TELEOP_SAFETY_STOP' : 'TELEOP_ACTION', session.device_id, transactionId, {
      session_id: session.session_id, action, reason, simulation: true, hardware_estop: false,
      vendor_message: acceptance.vendor_message,
    });
    return acceptance;
  }

  async stop(tenant, sessionId, input = {}) {
    const session = await this.requireActive(tenant, sessionId);
    const acceptance = await this.executeAction(session, input.safety === true ? 'safety.stop' : 'robot.stop', input.reason || 'operator-stop');
    session.motion_enabled = false;
    session.state = 'STOPPED';
    session.current_command = session.adapter.buildTeleopCommand({ sequence: session.last_sequence, linear_x_m_s: 0, angular_z_rad_s: 0 });
    return { session: publicSession(session), acceptance, stopped: true, hardware_estop: false };
  }

  async end(tenant, sessionId) {
    const session = await this.requireActive(tenant, sessionId);
    if (session.state !== 'STOPPED') await this.stop(tenant, sessionId, { reason: 'session-release' });
    this.store.releaseLease(tenant, session.lease.lease_id, session.lease_owner);
    this.store.audit(tenant, 'TELEOP_SESSION_RELEASED', session.device_id, null, { session_id: session.session_id, owner: session.owner, simulation: true });
    this.sessions.delete(sessionId);
    return { released: true, session_id: sessionId, zero_velocity_committed: true, simulation: true };
  }

  async expire(session) {
    if (this.expiring.has(session.session_id)) return;
    this.expiring.add(session.session_id);
    try {
      session.motion_enabled = false;
      session.state = 'EXPIRED';
      session.current_command = session.adapter.buildTeleopCommand({ sequence: session.last_sequence, linear_x_m_s: 0, angular_z_rad_s: 0 });
      await this.executeAction(session, 'robot.stop', 'heartbeat-timeout');
      this.store.releaseLease(session.tenant_id, session.lease.lease_id, session.lease_owner);
      session.expired_at_ms = Date.now();
      this.store.audit(session.tenant_id, 'TELEOP_SESSION_EXPIRED', session.device_id, null, {
        session_id: session.session_id, last_sequence: session.last_sequence,
        zero_velocity_committed: true, lease_released: true, simulation: true,
      });
    } finally {
      this.expiring.delete(session.session_id);
    }
  }

  async expireSessions() {
    const now = Date.now();
    for (const session of [...this.sessions.values()]) {
      if (session.state === 'EXPIRED') {
        if (now - session.expired_at_ms > EXPIRED_SESSION_RETENTION_MS) this.sessions.delete(session.session_id);
      } else if (now - session.last_heartbeat_ms > session.session_timeout_ms) {
        await this.expire(session);
      }
    }
  }

  close() {
    clearInterval(this.sweeper);
    this.sessions.clear();
  }
}
