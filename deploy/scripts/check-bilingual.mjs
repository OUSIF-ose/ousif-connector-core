import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };
const zh = read('README.md');
const en = read('README.en.md');
const shared = ['0.10.0', '0.9.0-draft.0', '0.2.0-draft.0', 'packages/risk-reduction', 'npm run test:adapters', 'Dockerfile', 'insurance-platform.js', 'InsurancePlatformService', 'Node.js 24', 'agibot-d1-ultra.js', 'smoke-adapters.mjs', '/app/data', 'OUSIF_ALLOW_LIVE=false', 'OUSIF_RATE_LIMIT', 'OUSIF_TELEOP_RATE_LIMIT', '127.0.0.1', '18080', '18081', '/ousif-lab/', '/onboarding/catalog', 'bootstrap', 'DEVICE_PROFILE_ONBOARDING', 'docker load', '--no-build', 'Kubernetes', 'EMQX', 'PostgreSQL', 'compose.lab.yml', 'lab.env.example', 'OUSIF_ALLOW_LIVE=true', 'OUSIF_API_KEY', 'OUSIF_LIVE_OFFLINE_AFTER_MS', 'ousif-lab-data', '409'];
for (const token of shared) {
  check(zh.includes(token), `README.md: shared token missing: ${token}`);
  check(en.includes(token), `README.en.md: shared token missing: ${token}`);
}
check(zh.includes('](README.en.md)'), 'README.md: link to English version missing');
check(en.includes('](README.md)'), 'README.en.md: link to Chinese version missing');
check(en.includes('working source of truth'), 'README.en.md: source-of-truth statement missing');
for (const term of ['目录约定', '构建与启动', '实验室真机只读接入', '不要在公网服务器上运行它', '心跳与普通请求限流', '端口与代理', '验证与回滚', '设备专项指南', 'Full English version']) check(zh.includes(term), `README.md: required section missing: ${term}`);
for (const term of ['Repository layout', 'Build and start', 'Read-only access of physical robots in a lab', 'Never run it on a public server', 'Heartbeat and ordinary-request rate limits', 'Ports and reverse proxy', 'Verification and rollback', 'Device-specific guides', 'full English translation']) check(en.includes(term), `README.en.md: required section missing: ${term}`);
if (failures.length) {
  console.error(failures.map((item) => `FAIL ${item}`).join('\n'));
  process.exit(1);
}
console.log(`PASS bilingual deployment README: ${shared.length} shared tokens, build, networking, persistence and rollback are aligned.`);
