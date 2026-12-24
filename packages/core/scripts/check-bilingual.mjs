import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };
const zh = read('README.md');
const en = read('README.en.md');
const shared = ['0.10.0', '0.2.0-draft.0', 'CR-015', 'SIMULATED_AUTHORIZATION', 'CONNECTOR_RELAY', 'SIM-INSURER-01', 'src/authorization.js', 'src/risk-runtime.js', 'src/insurance-store.js', 'InsurancePlatformService', '16', '23', '37', '65', '89', 'LIVE_CONTROL_UNAVAILABLE', 'LIVE_TELEOP_DISABLED', 'OUSIF_LIVE_OFFLINE_AFTER_MS', 'TECH_IDENTIFIED', 'Node.js 24', 'message_id', 'ACCEPTED', 'UNKNOWN', '20 Hz', '1800', 'OUSIF_ALLOW_LIVE=false', 'OUSIF_STORAGE_MODE=json-snapshot', 'OUSIF_RATE_LIMIT', 'OUSIF_TELEOP_RATE_LIMIT', 'src/circus.js', 'test/circus.test.js', 'S1|S2|S3|S4', 'D0–D3', 'COMPLETED', 'npm test', 'Level 1–3', 'L0–L3', 'L1–L4', 'spec_version', 'ousif/{tenant_id}/{device_type}/{device_id}/{message_type}/{direction}', 'ousif/v1/{tenant_id}/{device_id}/{channel}/{direction}', '99.9%', 'CR-012', 'src/topic-migration.js', 'CR-014', 'src/device-profile.js', 'src/onboarding.js', '/etc/ousif/device-profile.json', 'SIMULATED_UNTRUSTED'];
for (const token of shared) {
  check(zh.includes(token), `README.md: shared token missing: ${token}`);
  check(en.includes(token), `README.en.md: shared token missing: ${token}`);
}
check(zh.includes('](README.en.md)'), 'README.md: link to English version missing');
check(en.includes('](README.md)'), 'README.en.md: link to Chinese version missing');
check(en.includes('working source of truth'), 'README.en.md: source-of-truth statement missing');
for (const term of ['当前版本', '蓝本目标架构对照', '快速验证', 'API 与契约', '目录', '安全与证据', '部署', 'Full English version']) check(zh.includes(term), `README.md: required section missing: ${term}`);
for (const term of ['Current version', 'Blueprint target architecture', 'Quick verification', 'API and contracts', 'Directory guide', 'Safety and evidence', 'Deployment', 'full English translation']) check(en.includes(term), `README.en.md: required section missing: ${term}`);
if (failures.length) {
  console.error(failures.map((item) => `FAIL ${item}`).join('\n'));
  process.exit(1);
}
console.log(`PASS bilingual connector README: ${shared.length} shared tokens, API, file map, deployment and safety semantics are aligned.`);
