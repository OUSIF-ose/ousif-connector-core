import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, json, newId, nowIso, parseJson } from './contract.js';
import { INSURANCE_TABLES, insuranceOverview, migrateInsurance, projectInsurance } from './insurance-store.js';

const DEMO_DEVICES = [
  { device_id: 'sim-dji-m30-01', name: '大疆 M30 · 只读接入演示', device_class: 'UAV', profile_id: 'dji-cloud-readonly', adapter_id: 'dji-cloud', position: { latitude: 22.5431, longitude: 114.0579, altitude_m: 0 }, battery_percent: 92, capabilities: ['拓扑发现', 'OSD 遥测', 'HMS 告警'] },
  { device_id: 'sim-meituan-delivery-01', name: '美团物流 · 交接流程演示', device_class: 'UAV', profile_id: 'meituan-delivery-workflow', adapter_id: 'meituan-delivery', position: { latitude: 22.5452, longitude: 114.0612, altitude_m: 0 }, battery_percent: 88, capabilities: ['订单任务', '运输段', '交接追溯'] },
  { device_id: 'sim-agibot-x2-01', name: '智元灵犀 X2 · 远程导览演示', device_class: 'ROBOT', profile_id: 'agibot-x2-remote-guide', adapter_id: 'agibot-aimrt', position: { latitude: 22.5418, longitude: 114.0601, altitude_m: 0 }, battery_percent: 95, capabilities: ['业务状态读取', '导览启停', '暂停／继续', '讲解调度', '按需状态感知'] },
  { device_id: 'sim-agibot-d1-ultra-01', name: '智元 D1 Ultra · HighLevel 远遥演示', device_class: 'ROBOT_DOG', profile_id: 'agibot-d1-ultra-highlevel', adapter_id: 'agibot-d1-ultra', position: { latitude: 22.5424, longitude: 114.0592, altitude_m: 0 }, battery_percent: 90, capabilities: ['HighLevel 状态', '站立／趴下', '20 Hz 限速远遥', '250 ms 指令有效期', '超时零速度'] },
  { device_id: 'sim-ugv-01', name: '园区配送车 · 通用模拟器', device_class: 'UGV', profile_id: 'generic-ugv', adapter_id: 'ousif-simulator', position: { latitude: 22.5405, longitude: 114.0586, altitude_m: 0 }, battery_percent: 81, capabilities: ['区域巡逻', '运输段', '安全停止'] },
  { device_id: 'sim-dock-01', name: '自动机场 · 设施联动演示', device_class: 'INFRA', profile_id: 'generic-dock', adapter_id: 'ousif-simulator', position: { latitude: 22.5434, longitude: 114.0582, altitude_m: 0 }, battery_percent: 100, capabilities: ['在线状态', '联锁状态', '事件审计'] },
];

export class Store {
  constructor(filename, options = {}) {
    const file = filename || process.env.OUSIF_DB || path.resolve('data/ousif.db');
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.snapshotFile = file === ':memory:' ? null : `${file}.snapshot.json`;
    this.storageMode = 'sqlite';
    const forceSnapshot = options.snapshot === true || process.env.OUSIF_STORAGE_MODE === 'json-snapshot';
    if (forceSnapshot) {
      this.useSnapshotStore();
      this.migrate();
      this.restoreSnapshot();
      this.seed();
      this.persist();
      return;
    }
    this.db = new DatabaseSync(file);
    const requestedMode = (process.env.OUSIF_SQLITE_JOURNAL || 'WAL').toUpperCase();
    if (!['WAL', 'DELETE'].includes(requestedMode)) throw new Error('OUSIF_SQLITE_JOURNAL must be WAL or DELETE');
    this.journalMode = requestedMode;
    try {
      this.db.exec(`PRAGMA journal_mode=${requestedMode};`);
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
      this.migrate();
      this.seed();
    } catch (error) {
      if (file === ':memory:' || !/disk I\/O error/i.test(error.message)) throw error;
      try { this.db.close(); } catch {}
      console.warn('File-backed SQLite is unavailable in this runtime; using explicit JSON snapshot storage for the simulator.');
      this.useSnapshotStore();
      this.migrate();
      this.restoreSnapshot();
      this.seed();
      this.persist();
    }
  }
  useSnapshotStore() {
    this.db = new DatabaseSync(':memory:');
    this.journalMode = 'MEMORY';
    this.storageMode = 'json-snapshot';
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  }
  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS devices (
        tenant_id TEXT NOT NULL, device_id TEXT NOT NULL, adapter_id TEXT NOT NULL,
        profile_id TEXT NOT NULL, data TEXT NOT NULL, telemetry TEXT,
        updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, device_id)
      );
      CREATE TABLE IF NOT EXISTS telemetry (
        tenant_id TEXT NOT NULL, message_id TEXT NOT NULL, device_id TEXT NOT NULL,
        sequence INTEGER NOT NULL, payload TEXT NOT NULL, occurred_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, message_id)
      );
      CREATE INDEX IF NOT EXISTS telemetry_device ON telemetry(tenant_id, device_id, sequence);
      CREATE TABLE IF NOT EXISTS tasks (
        tenant_id TEXT NOT NULL, transaction_id TEXT NOT NULL, source TEXT NOT NULL,
        action TEXT NOT NULL, device_id TEXT NOT NULL, request_hash TEXT NOT NULL,
        state TEXT NOT NULL, request TEXT NOT NULL, result TEXT, adapter_id TEXT NOT NULL,
        simulation INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, source, transaction_id, action)
      );
      CREATE INDEX IF NOT EXISTS tasks_tenant ON tasks(tenant_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS leases (
        tenant_id TEXT NOT NULL, device_id TEXT NOT NULL, lease_id TEXT NOT NULL,
        owner TEXT NOT NULL, generation INTEGER NOT NULL, expires_at TEXT NOT NULL,
        scopes TEXT NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, device_id)
      );
      CREATE TABLE IF NOT EXISTS device_types (
        tenant_id TEXT NOT NULL, type_id TEXT NOT NULL, data TEXT NOT NULL,
        updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, type_id)
      );
      CREATE TABLE IF NOT EXISTS onboarding_sessions (
        tenant_id TEXT NOT NULL, session_id TEXT NOT NULL, data TEXT NOT NULL,
        updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, session_id)
      );
      CREATE INDEX IF NOT EXISTS onboarding_tenant ON onboarding_sessions(tenant_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL,
        event_type TEXT NOT NULL, entity_id TEXT NOT NULL, transaction_id TEXT,
        payload TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS audit_tenant ON audit(tenant_id, id DESC);
      CREATE TABLE IF NOT EXISTS domain_records (
        tenant_id TEXT NOT NULL, collection TEXT NOT NULL, entity_id TEXT NOT NULL,
        data TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, collection, entity_id)
      );
      CREATE INDEX IF NOT EXISTS domain_records_tenant ON domain_records(tenant_id, collection, updated_at DESC);
      CREATE TABLE IF NOT EXISTS offline_receipts (
        tenant_id TEXT NOT NULL, receipt_id TEXT NOT NULL, authorization_id TEXT NOT NULL,
        device_id TEXT NOT NULL, nonce TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, receipt_id)
      );
      CREATE INDEX IF NOT EXISTS offline_receipts_authorization ON offline_receipts(tenant_id, authorization_id, created_at DESC);
    `);
    migrateInsurance(this.db);
  }
  seed() {
    this.db.exec('BEGIN');
    try {
      for (const item of DEMO_DEVICES) {
        const device = { ...item, tenant_id: 'demo', profile_version: '1.0.0-draft', simulation: true, gate_state: 'OPERATION_READY', data_level: 'L1', health: 'ONLINE', aliases: {}, unsupported: ['真实设备控制（未授权）'] };
        this.db.prepare('INSERT OR IGNORE INTO devices (tenant_id, device_id, adapter_id, profile_id, data, telemetry, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run('demo', device.device_id, device.adapter_id, device.profile_id, json(device), json({ position: item.position, battery_percent: item.battery_percent, observed_at: nowIso() }), nowIso());
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  getDevice(tenant, id) {
    const row = this.db.prepare('SELECT * FROM devices WHERE tenant_id = ? AND device_id = ?').get(tenant, id);
    return row ? { ...parseJson(row.data, {}), telemetry: parseJson(row.telemetry, null), updated_at: row.updated_at } : null;
  }
  listDevices(tenant) {
    return this.db.prepare('SELECT * FROM devices WHERE tenant_id = ? ORDER BY device_id').all(tenant)
      .map((row) => ({ ...parseJson(row.data, {}), telemetry: parseJson(row.telemetry, null), updated_at: row.updated_at }));
  }
  registerDevice(tenant, input) {
    const now = nowIso();
    // A device_id stands for either a simulated or a physical device for good: a physical device that became
    // "simulated" would get simulated receipts for its commands.
    const existing = this.getDevice(tenant, input.device_id);
    if (existing && (existing.simulation === false) !== (input.simulation === false)) {
      throw new HttpError(409, 'DEVICE_MODE_CONFLICT', existing.simulation === false
        ? '该 device_id 已登记为真实设备，不能改成模拟设备'
        : '该 device_id 已登记为模拟设备，不能改成真实设备；请换一个 device_id');
    }
    const device = { ...input, tenant_id: tenant, simulation: input.simulation !== false, gate_state: input.gate_state || 'TECH_IDENTIFIED', health: input.health || 'ONLINE', data_level: input.data_level || 'L1', aliases: input.aliases || {} };
    this.db.prepare(`INSERT INTO devices (tenant_id, device_id, adapter_id, profile_id, data, telemetry, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, device_id) DO UPDATE SET
      adapter_id=excluded.adapter_id, profile_id=excluded.profile_id, data=excluded.data, updated_at=excluded.updated_at`)
      .run(tenant, device.device_id, device.adapter_id, device.profile_id, json(device), json(input.telemetry || null), now);
    this.audit(tenant, 'DEVICE_REGISTERED', device.device_id, null, { adapter_id: device.adapter_id, simulation: device.simulation });
    return this.getDevice(tenant, device.device_id);
  }
  getDeviceType(tenant, id) {
    const row = this.db.prepare('SELECT * FROM device_types WHERE tenant_id = ? AND type_id = ?').get(tenant, id);
    return row ? parseJson(row.data, null) : null;
  }
  listDeviceTypes(tenant) {
    return this.db.prepare('SELECT * FROM device_types WHERE tenant_id = ? ORDER BY type_id').all(tenant)
      .map((row) => parseJson(row.data, null)).filter(Boolean);
  }
  saveDeviceType(tenant, type) {
    const now = nowIso();
    this.db.prepare(`INSERT INTO device_types (tenant_id, type_id, data, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(tenant_id, type_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at`)
      .run(tenant, type.type_id, json(type), now);
    this.persist();
    return this.getDeviceType(tenant, type.type_id);
  }
  getOnboarding(tenant, id) {
    const row = this.db.prepare('SELECT * FROM onboarding_sessions WHERE tenant_id = ? AND session_id = ?').get(tenant, id);
    return row ? parseJson(row.data, null) : null;
  }
  listOnboarding(tenant) {
    return this.db.prepare('SELECT * FROM onboarding_sessions WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT 100').all(tenant)
      .map((row) => parseJson(row.data, null)).filter(Boolean);
  }
  saveOnboarding(tenant, session) {
    const now = nowIso();
    this.db.prepare(`INSERT INTO onboarding_sessions (tenant_id, session_id, data, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(tenant_id, session_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at`)
      .run(tenant, session.session_id, json(session), now);
    this.persist();
    return this.getOnboarding(tenant, session.session_id);
  }
  recordTelemetry(tenant, input) {
    const inserted = this.db.prepare('INSERT OR IGNORE INTO telemetry (tenant_id, message_id, device_id, sequence, payload, occurred_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(tenant, input.message_id, input.device_id, input.sequence || 0, json(input.payload), input.occurred_at);
    if (inserted.changes) {
      const current = this.getDevice(tenant, input.device_id);
      if (current) this.db.prepare('UPDATE devices SET telemetry = ?, updated_at = ? WHERE tenant_id = ? AND device_id = ?')
        .run(json(input.payload), nowIso(), tenant, input.device_id);
      this.audit(tenant, 'TELEMETRY_ACCEPTED', input.device_id, input.transaction_id || null, { message_id: input.message_id, duplicate: false });
    }
    return { duplicate: !inserted.changes, message_id: input.message_id };
  }
  findTask(tenant, source, transactionId, action) {
    const row = this.db.prepare('SELECT * FROM tasks WHERE tenant_id = ? AND source = ? AND transaction_id = ? AND action = ?').get(tenant, source, transactionId, action);
    return this.task(row);
  }
  getTask(tenant, transactionId) {
    return this.task(this.db.prepare('SELECT * FROM tasks WHERE tenant_id = ? AND transaction_id = ?').get(tenant, transactionId));
  }
  task(row) {
    return row ? { tenant_id: row.tenant_id, transaction_id: row.transaction_id, source: row.source, action: row.action, device_id: row.device_id, request_hash: row.request_hash, state: row.state, request: parseJson(row.request, {}), result: parseJson(row.result, null), adapter_id: row.adapter_id, simulation: !!row.simulation, created_at: row.created_at, updated_at: row.updated_at } : null;
  }
  createTask(input) {
    this.db.prepare(`INSERT INTO tasks (tenant_id, transaction_id, source, action, device_id, request_hash, state, request, result, adapter_id, simulation, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(input.tenant_id, input.transaction_id, input.source, input.action, input.device_id, input.request_hash, input.state, json(input.request), json(input.result || null), input.adapter_id, input.simulation ? 1 : 0, input.created_at, input.created_at);
    return this.getTask(input.tenant_id, input.transaction_id);
  }
  updateTask(tenant, transactionId, state, result) {
    this.db.prepare('UPDATE tasks SET state = ?, result = ?, updated_at = ? WHERE tenant_id = ? AND transaction_id = ?')
      .run(state, json(result), nowIso(), tenant, transactionId);
    return this.getTask(tenant, transactionId);
  }
  listTasks(tenant, limit = 100) {
    return this.db.prepare('SELECT * FROM tasks WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?').all(tenant, limit).map((row) => this.task(row));
  }
  getLatestLease(tenant, deviceId) {
    const row = this.db.prepare('SELECT * FROM leases WHERE tenant_id = ? AND device_id = ?').get(tenant, deviceId);
    return row ? { ...row, scopes: parseJson(row.scopes, []) } : null;
  }
  getLease(tenant, deviceId) {
    const row = this.db.prepare('SELECT * FROM leases WHERE tenant_id = ? AND device_id = ? AND state = ?').get(tenant, deviceId, 'ACTIVE');
    return row ? { ...row, scopes: parseJson(row.scopes, []) } : null;
  }
  saveLease(lease) {
    this.db.prepare(`INSERT INTO leases (tenant_id, device_id, lease_id, owner, generation, expires_at, scopes, state, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?) ON CONFLICT(tenant_id, device_id) DO UPDATE SET
      lease_id=excluded.lease_id, owner=excluded.owner, generation=excluded.generation, expires_at=excluded.expires_at, scopes=excluded.scopes, state='ACTIVE', updated_at=excluded.updated_at`)
      .run(lease.tenant_id, lease.device_id, lease.lease_id, lease.owner, lease.generation, lease.expires_at, json(lease.scopes), nowIso());
    return this.getLease(lease.tenant_id, lease.device_id);
  }
  releaseLease(tenant, leaseId, owner = null) {
    const current = this.db.prepare('SELECT * FROM leases WHERE tenant_id = ? AND lease_id = ? AND state = ?').get(tenant, leaseId, 'ACTIVE');
    if (!current) return false;
    if (owner && current.owner !== owner) return false;
    this.db.prepare('UPDATE leases SET state = ?, updated_at = ? WHERE tenant_id = ? AND lease_id = ?').run('RELEASED', nowIso(), tenant, leaseId);
    return true;
  }
  audit(tenant, eventType, entityId, transactionId, payload) {
    this.db.prepare('INSERT INTO audit (tenant_id, event_type, entity_id, transaction_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(tenant, eventType, entityId, transactionId, json(payload), nowIso());
    this.persist();
  }
  listAudit(tenant, limit = 100) {
    return this.db.prepare('SELECT * FROM audit WHERE tenant_id = ? ORDER BY id DESC LIMIT ?').all(tenant, limit)
      .map((row) => ({ ...row, payload: parseJson(row.payload, {}) }));
  }
  getDomainRecord(tenant, collection, id) {
    const row = this.db.prepare('SELECT data FROM domain_records WHERE tenant_id = ? AND collection = ? AND entity_id = ?').get(tenant, collection, id);
    return row ? parseJson(row.data, null) : null;
  }
  listDomainRecords(tenant, collection, limit = 100) {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 1000);
    return this.db.prepare('SELECT data FROM domain_records WHERE tenant_id = ? AND collection = ? ORDER BY updated_at DESC LIMIT ?').all(tenant, collection, safeLimit)
      .map((row) => parseJson(row.data, null)).filter(Boolean);
  }
  insuranceDatabaseOverview(tenant) { return insuranceOverview(this.db, tenant); }
  saveDomainRecord(tenant, collection, id, record) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(collection)) throw new Error('Invalid domain collection');
    const now = nowIso();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`INSERT INTO domain_records (tenant_id, collection, entity_id, data, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, collection, entity_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at`)
        .run(tenant, collection, id, json(record), now);
      projectInsurance(this.db, tenant, collection, id, record, now);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.persist();
    return this.getDomainRecord(tenant, collection, id);
  }
  claimOfflineReceipt(tenant, receipt) {
    const inserted = this.db.prepare('INSERT OR IGNORE INTO offline_receipts (tenant_id, receipt_id, authorization_id, device_id, nonce, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(tenant, receipt.receipt_id, receipt.authorization_id, receipt.device_id, receipt.nonce, json(receipt), nowIso());
    this.persist();
    return inserted.changes === 1;
  }
  persist() {
    if (this.storageMode !== 'json-snapshot' || !this.snapshotFile) return;
    const tables = {};
    for (const table of ['devices', 'telemetry', 'tasks', 'leases', 'device_types', 'onboarding_sessions', 'audit', 'domain_records', 'offline_receipts', ...INSURANCE_TABLES]) {
      tables[table] = this.db.prepare(`SELECT * FROM ${table}`).all();
    }
    const temporary = `${this.snapshotFile}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, saved_at: nowIso(), tables }), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, this.snapshotFile);
  }
  restoreSnapshot() {
    if (!this.snapshotFile || !fs.existsSync(this.snapshotFile)) return;
    const snapshot = JSON.parse(fs.readFileSync(this.snapshotFile, 'utf8'));
    if (snapshot.version !== 1 || !snapshot.tables) throw new Error('Invalid OUSIF JSON snapshot');
    for (const table of ['devices', 'telemetry', 'tasks', 'leases', 'device_types', 'onboarding_sessions', 'audit', 'domain_records', 'offline_receipts', ...INSURANCE_TABLES]) {
      for (const row of snapshot.tables[table] || []) {
        const columns = Object.keys(row);
        const placeholders = columns.map(() => '?').join(', ');
        this.db.prepare(`INSERT OR REPLACE INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`).run(...columns.map((column) => row[column]));
      }
    }
    for (const row of snapshot.tables.domain_records || []) {
      projectInsurance(this.db, row.tenant_id, row.collection, row.entity_id, parseJson(row.data, {}), row.updated_at);
    }
  }
  close() {
    if (this.closed) return;
    this.persist();
    this.db.close();
    this.closed = true;
  }
}
