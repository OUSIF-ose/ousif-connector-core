import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry, createDefaultRegistry } from './adapters.js';
import { HttpError, assertTenant, uuid } from './contract.js';
import { ConnectorService } from './service.js';
import { Store } from './store.js';
import { VERSION } from './version.js';

const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || '0.0.0.0';
const publicDir = process.env.OUSIF_CONSOLE_DIST ? path.resolve(process.env.OUSIF_CONSOLE_DIST) : null;
if (process.env.OUSIF_ALLOW_LIVE === 'true' && !process.env.OUSIF_API_KEY) {
  console.error('OUSIF_ALLOW_LIVE=true requires OUSIF_API_KEY / 接入真实设备必须设置访问密钥 OUSIF_API_KEY');
  process.exit(1);
}
const rate = new Map();
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function send(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...headers });
  res.end(body);
}
function secureHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, X-Request-Id');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  if (process.env.OUSIF_CORS_ORIGIN) res.setHeader('Access-Control-Allow-Origin', process.env.OUSIF_CORS_ORIGIN);
}
function rateLimit(req) {
  const isHeartbeat = req.method === 'POST' && /\/teleop\/sessions\/[^/]+\/heartbeat\/?$/.test(req.url || '');
  const group = isHeartbeat ? 'teleop' : (['GET', 'OPTIONS'].includes(req.method) ? 'read' : 'write');
  const key = `${req.socket.remoteAddress || 'unknown'}:${group}`;
  const defaultLimit = group === 'read' ? 600 : (group === 'teleop' ? 1800 : 120);
  const configuredLimit = group === 'teleop' ? process.env.OUSIF_TELEOP_RATE_LIMIT : process.env.OUSIF_RATE_LIMIT;
  const limit = Number(configuredLimit || defaultLimit);
  const now = Date.now();
  const current = rate.get(key);
  if (!current || current.reset < now) { rate.set(key, { count: 1, reset: now + 60_000 }); return; }
  current.count += 1;
  if (current.count > limit) throw new HttpError(429, 'RATE_LIMITED', '请求过于频繁，请稍后重试');
}
function authorize(req) {
  const expected = process.env.OUSIF_API_KEY;
  if (!expected) return;
  const provided = req.headers['x-api-key'] || '';
  const a = Buffer.from(String(provided));
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, 'UNAUTHORIZED', 'X-API-Key 无效');
}
async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_048_576) throw new HttpError(413, 'BODY_TOO_LARGE', '请求体不得超过 1 MB');
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'INVALID_JSON', '请求体必须是有效 JSON'); }
}
function match(pathname, pattern) {
  const a = pathname.split('/').filter(Boolean);
  const b = pattern.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < b.length; i += 1) {
    if (b[i].startsWith(':')) params[b[i].slice(1)] = decodeURIComponent(a[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}
function serveStatic(req, res) {
  if (!publicDir || !fs.existsSync(publicDir)) return false;
  let pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname.startsWith('/ousif-lab/')) pathname = pathname.slice('/ousif-lab'.length);
  if (pathname === '/ousif-lab') pathname = '/';
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
  let file = path.resolve(publicDir, relative || 'index.html');
  if (!file.startsWith(`${publicDir}${path.sep}`) && file !== path.join(publicDir, 'index.html')) return false;
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(publicDir, 'index.html');
  if (!fs.existsSync(file)) return false;
  res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': path.extname(file) === '.html' ? 'no-cache' : 'public, max-age=3600' });
  fs.createReadStream(file).pipe(res);
  return true;
}

const store = new Store();
const registry = await createDefaultRegistry();
const service = new ConnectorService(store, registry);
await service.riskRuntime.ready;
const timers = new Set();
function completeSimulation(task) {
  if (!task?.simulation || task.state !== 'ACCEPTED') return;
  const timer = setTimeout(() => {
    timers.delete(timer);
    try {
      service.reportResult(task.tenant_id, {
        transaction_id: task.transaction_id, state: 'SUCCEEDED', evidence_id: `sim_evidence_${task.transaction_id}`,
        result: { simulated_execution: true, notice: '该终态由模拟器产生，不是实机证据。' },
      });
    } catch (error) { if (error.code !== 'TASK_ALREADY_TERMINAL') console.error('simulation completion failed', error.message); }
  }, Number(process.env.OUSIF_SIMULATION_DELAY_MS || 800));
  timer.unref();
  timers.add(timer);
}

async function handle(req, res) {
  secureHeaders(res);
  res.setHeader('X-Request-Id', req.headers['x-request-id'] || uuid());
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  rateLimit(req);
  const pathname = new URL(req.url, 'http://localhost').pathname.replace(/\/$/, '') || '/';
  if (pathname === '/healthz') { send(res, 200, { ok: true, service: 'ousif-connector-core', version: VERSION, simulation_only: process.env.OUSIF_ALLOW_LIVE !== 'true', sqlite_journal: store.journalMode, storage_mode: store.storageMode }); return; }
  if (!pathname.startsWith('/connector/v1/')) {
    if (serveStatic(req, res)) return;
    throw new HttpError(404, 'NOT_FOUND', '资源不存在');
  }
  authorize(req);
  const routes = [
    ['GET', '/connector/v1/:tenant/system', ({ tenant }) => service.system(tenant)],
    ['GET', '/connector/v1/:tenant/devices', ({ tenant }) => service.devices(tenant)],
    ['POST', '/connector/v1/:tenant/devices', ({ tenant }, input) => service.register(tenant, input)],
    ['POST', '/connector/v1/:tenant/telemetry', ({ tenant }, input) => service.reportTelemetry(tenant, input)],
    ['GET', '/connector/v1/:tenant/adapters', () => service.adapters()],
    ['POST', '/connector/v1/:tenant/adapters/:adapter/ingest', ({ tenant, adapter }, input) => service.ingestVendor(tenant, adapter, input)],
    ['GET', '/connector/v1/:tenant/tasks', ({ tenant }) => service.tasks(tenant)],
    ['POST', '/connector/v1/:tenant/tasks', ({ tenant }, input) => service.dispatch(tenant, input)],
    ['POST', '/connector/v1/:tenant/tasks/:transaction/results', ({ tenant, transaction }, input) => service.reportResult(tenant, { ...input, transaction_id: transaction })],
    ['POST', '/connector/v1/:tenant/leases', ({ tenant }, input) => service.acquireLease(tenant, input)],
    ['DELETE', '/connector/v1/:tenant/leases/:lease', ({ tenant, lease }, input) => service.releaseLease(tenant, { ...input, lease_id: lease })],
    ['POST', '/connector/v1/:tenant/teleop/sessions', ({ tenant }, input) => service.createTeleopSession(tenant, input)],
    ['POST', '/connector/v1/:tenant/teleop/sessions/:session/heartbeat', ({ tenant, session }, input) => service.heartbeatTeleopSession(tenant, session, input)],
    ['POST', '/connector/v1/:tenant/teleop/sessions/:session/action', ({ tenant, session }, input) => service.dispatchTeleopAction(tenant, session, input)],
    ['POST', '/connector/v1/:tenant/teleop/sessions/:session/stop', ({ tenant, session }, input) => service.stopTeleopSession(tenant, session, input)],
    ['DELETE', '/connector/v1/:tenant/teleop/sessions/:session', ({ tenant, session }) => service.endTeleopSession(tenant, session)],
    ['GET', '/connector/v1/:tenant/audit', ({ tenant }) => service.audit(tenant)],
    ['GET', '/connector/v1/:tenant/onboarding/catalog', ({ tenant }) => service.onboardingCatalog(tenant)],
    ['POST', '/connector/v1/:tenant/onboarding/device-types', ({ tenant }, input) => service.createDeviceType(tenant, input)],
    ['GET', '/connector/v1/:tenant/onboarding/sessions', ({ tenant }) => service.listOnboarding(tenant)],
    ['POST', '/connector/v1/:tenant/onboarding/sessions', ({ tenant }, input) => service.createOnboarding(tenant, input)],
    ['GET', '/connector/v1/:tenant/onboarding/sessions/:session', ({ tenant, session }) => service.getOnboarding(tenant, session)],
    ['POST', '/connector/v1/:tenant/onboarding/sessions/:session/self-check', ({ tenant, session }, input) => service.selfCheckOnboarding(tenant, session, input)],
    ['POST', '/connector/v1/:tenant/onboarding/sessions/:session/connectivity', ({ tenant, session }) => service.connectOnboarding(tenant, session)],
    ['POST', '/connector/v1/:tenant/onboarding/sessions/:session/scenario-check', ({ tenant, session }, input) => service.scenarioCheckOnboarding(tenant, session, input)],
    ['POST', '/connector/v1/:tenant/scenarios/:scene/run', ({ tenant, scene }) => service.runScenario(tenant, scene)],
    ['GET', '/connector/v1/:tenant/authorizations', ({ tenant }) => service.listAuthorizations(tenant)],
    ['POST', '/connector/v1/:tenant/authorizations', ({ tenant }, input) => service.issueAuthorization(tenant, input)],
    ['GET', '/connector/v1/:tenant/authorizations/:authorization', ({ tenant, authorization }) => service.getAuthorization(tenant, authorization)],
    ['POST', '/connector/v1/:tenant/authorizations/:authorization/verify', ({ tenant, authorization }, input) => service.verifyAuthorization(tenant, authorization, input)],
    ['POST', '/connector/v1/:tenant/authorizations/:authorization/revoke', ({ tenant, authorization }, input) => service.revokeAuthorization(tenant, authorization, input)],
    ['GET', '/connector/v1/:tenant/coordination-domains', ({ tenant }) => service.listCoordinationDomains(tenant)],
    ['POST', '/connector/v1/:tenant/coordination-domains', ({ tenant }, input) => service.createCoordinationDomain(tenant, input)],
    ['POST', '/connector/v1/:tenant/coordination-domains/:domain/execute', ({ tenant, domain }, input) => service.executeCoordinationDomain(tenant, domain, input)],
    ['POST', '/connector/v1/:tenant/northbound/tasks', ({ tenant }, input) => service.planNorthbound(tenant, input)],
    ['GET', '/connector/v1/:tenant/model-adapters', ({ tenant }) => service.listModelAdapters(tenant)],
    ['POST', '/connector/v1/:tenant/model-adapters', ({ tenant }, input) => service.registerModelAdapter(tenant, input)],
    ['GET', '/connector/v1/:tenant/risk/catalog', () => service.riskCatalog()],
    ['GET', '/connector/v1/:tenant/risk/events', ({ tenant }) => service.listRiskEvents(tenant)],
    ['POST', '/connector/v1/:tenant/risk/events', ({ tenant }, input) => service.createRiskEvent(tenant, input)],
    ['POST', '/connector/v1/:tenant/risk/events/:event/assess', ({ tenant, event }, input) => service.assessRiskEvent(tenant, event, input)],
    ['GET', '/connector/v1/:tenant/risk/mitigations', ({ tenant }) => service.listMitigations(tenant)],
    ['POST', '/connector/v1/:tenant/risk/mitigations', ({ tenant }, input) => service.createMitigation(tenant, input)],
    ['POST', '/connector/v1/:tenant/risk/mitigations/:mitigation/complete', ({ tenant, mitigation }, input) => service.completeMitigation(tenant, mitigation, input)],
    ['GET', '/connector/v1/:tenant/insurance/providers', () => service.insuranceProviders()],
    ['GET', '/connector/v1/:tenant/insurance/policies', ({ tenant }) => service.listPolicies(tenant)],
    ['POST', '/connector/v1/:tenant/insurance/policies', ({ tenant }, input) => service.createPolicy(tenant, input)],
    ['POST', '/connector/v1/:tenant/insurance/coverage/check', ({ tenant }, input) => service.checkCoverage(tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/claims', ({ tenant }) => service.listClaims(tenant)],
    ['POST', '/connector/v1/:tenant/insurance/claims', ({ tenant }, input) => service.createClaim(tenant, input)],
    ['POST', '/connector/v1/:tenant/insurance/claims/:claim/submit', ({ tenant, claim }, input) => service.submitClaim(tenant, claim, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/bootstrap', ({ tenant }) => service.insuranceCall('platformBootstrap', tenant)],
    ['GET', '/connector/v1/:tenant/insurance/platform/catalog', () => service.insuranceCall('platformCatalog')],
    ['GET', '/connector/v1/:tenant/insurance/platform/overview', ({ tenant }) => service.insuranceCall('platformOverview', tenant)],
    ['GET', '/connector/v1/:tenant/insurance/platform/organizations', ({ tenant }) => service.insuranceCall('listOrganizations', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/organizations', ({ tenant }, input) => service.insuranceCall('registerOrganization', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/models', ({ tenant }) => service.insuranceCall('listModels', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/models', ({ tenant }, input) => service.insuranceCall('registerModel', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/assets', ({ tenant }) => service.insuranceCall('listAssets', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/assets', ({ tenant }, input) => service.insuranceCall('registerAsset', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/assets/:asset/dossier', ({ tenant, asset }) => service.insuranceCall('assetDossier', tenant, asset)],
    ['GET', '/connector/v1/:tenant/insurance/platform/components', ({ tenant }) => service.insuranceCall('listComponents', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/components', ({ tenant }, input) => service.insuranceCall('registerComponent', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/component-instances', ({ tenant }) => service.insuranceCall('listComponentInstances', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/component-instances', ({ tenant }, input) => service.insuranceCall('registerComponentInstance', tenant, input)],
    ['POST', '/connector/v1/:tenant/insurance/platform/component-actions', ({ tenant }, input) => service.insuranceCall('recordComponentAction', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/installations', ({ tenant }) => service.insuranceCall('listInstallations', tenant)],
    ['GET', '/connector/v1/:tenant/insurance/platform/operators', ({ tenant }) => service.insuranceCall('listOperators', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/operators', ({ tenant }, input) => service.insuranceCall('registerOperator', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/credentials', ({ tenant }) => service.insuranceCall('listCredentials', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/credentials', ({ tenant }, input) => service.insuranceCall('registerCredential', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/observations', ({ tenant }) => service.insuranceCall('listObservations', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/observations', ({ tenant }, input) => service.insuranceCall('recordObservation', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/inspections', ({ tenant }) => service.insuranceCall('listInspections', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/inspections', ({ tenant }, input) => service.insuranceCall('recordInspection', tenant, input)],
    ['POST', '/connector/v1/:tenant/insurance/platform/inspections/:inspection/risk-link', ({ tenant, inspection }, input) => service.insuranceCall('linkInspectionRisk', tenant, inspection, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/maintenance', ({ tenant }) => service.insuranceCall('listMaintenance', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/maintenance', ({ tenant }, input) => service.insuranceCall('createMaintenance', tenant, input)],
    ['POST', '/connector/v1/:tenant/insurance/platform/maintenance/:workorder/complete', ({ tenant, workorder }, input) => service.insuranceCall('completeMaintenance', tenant, workorder, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/service-plans', ({ tenant }) => service.insuranceCall('listServicePlans', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/service-plans', ({ tenant }, input) => service.insuranceCall('registerServicePlan', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/products', ({ tenant }) => service.insuranceCall('listInsuranceProducts', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/products', ({ tenant }, input) => service.insuranceCall('registerInsuranceProduct', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/partner-links', ({ tenant }) => service.insuranceCall('listPartnerLinks', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/partner-links', ({ tenant }, input) => service.insuranceCall('registerPartnerLink', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/imports', ({ tenant }) => service.insuranceCall('listImportBatches', tenant)],
    ['POST', '/connector/v1/:tenant/insurance/platform/imports', ({ tenant }, input) => service.insuranceCall('importRecords', tenant, input)],
    ['GET', '/connector/v1/:tenant/insurance/platform/interventions', ({ tenant }) => service.insuranceCall('listInterventions', tenant)],
  ];
  for (const [method, pattern, handler] of routes) {
    if (req.method !== method) continue;
    const params = match(pathname, pattern);
    if (!params) continue;
    // Every API path is tenant-scoped; reject an invalid tenant before any handler runs.
    assertTenant(params.tenant);
    const input = ['POST', 'DELETE'].includes(req.method) ? await body(req) : {};
    const result = await handler(params, input);
    if (req.method === 'POST' && pattern === '/connector/v1/:tenant/tasks') completeSimulation(result);
    if (req.method === 'POST' && pattern.includes('/scenarios/')) result.tasks.forEach(completeSimulation);
    send(res, req.method === 'POST' && pattern === '/connector/v1/:tenant/devices' ? 201 : 200, { data: result, request_id: res.getHeader('X-Request-Id') });
    return;
  }
  throw new HttpError(404, 'API_NOT_FOUND', '接口不存在');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    const status = error.status || 500;
    if (status >= 500) console.error(error);
    if (!res.headersSent) send(res, status, { error: { code: error.code || 'INTERNAL_ERROR', message: error.message || '服务器内部错误', details: error.details }, request_id: res.getHeader('X-Request-Id') }, status === 429 ? { 'Retry-After': '60' } : {});
  });
});
server.listen(port, host, () => console.log(`OUSIF connector draft listening on http://${host}:${port}; adapters=${registry.list().map((item) => item.id).join(',')}`));
function shutdown() {
  for (const timer of timers) clearTimeout(timer);
  service.close();
  server.close(() => { store.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

export { server, service };
