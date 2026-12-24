import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };
const zh = read('README.md');
const en = read('README.en.md');
const shared = ['20 Hz', '250 ms', 'SIMULATION_LOCAL', '18', '40', 'documented-not-verified-on-robot', 'profiles/d1-ultra.device-profile.json', 'profiles/x2-ultra.device-profile.json', 'vendor_path=null', 'vendor_method=null', 'vendor_topic=null', 'OUSIF_API_ROOT', 'POST /connector/v1/demo/scenarios/S4/run', 'sim-agibot-d1-ultra-01', 'sim-agibot-x2-01', 'src/agibot-d1-ultra.js', 'src/agibot-aimrt.js', 'Ubuntu 22.04', 'ROS 2 Humble', '/cmd_vel', 'L1+R1', 'Apache-2.0', 'OUSIF-ose', 'ousif', 'npm test'];
for (const token of shared) {
  check(zh.includes(token), `README.md: shared token missing: ${token}`);
  check(en.includes(token), `README.en.md: shared token missing: ${token}`);
}
check(zh.includes('](README.en.md)'), 'README.md: link to English version missing');
check(en.includes('](README.md)'), 'README.en.md: link to Chinese version missing');
check(en.includes('working source of truth'), 'README.en.md: source-of-truth statement missing');
for (const term of ['当前交付', 'D1 Ultra', '灵犀 X2', 'S4', '运行示例', '实机接入前置条件', '公开资料', '软件停止不等于硬件急停', '全身卸力瘫倒', '3 秒无数据', 'SDK 无电池保护', '只能运行模拟', 'Full English version']) {
  check(zh.includes(term), `README.md: required section or safety term missing: ${term}`);
}
for (const term of ['Current delivery', 'D1 Ultra', 'Lingxi X2', 'S4', 'Run the examples', 'Live-device prerequisites', 'Public references', 'not a hardware emergency stop', 'full-body joint power loss and collapse', '3 seconds without SDK data', 'absence of SDK battery protection', 'only simulation is permitted', 'full English translation']) {
  check(en.includes(term), `README.en.md: required section or safety term missing: ${term}`);
}
check(!en.includes('work fence'), 'README.en.md: invalid work-fence wording found');
// The edge agents have their own README pair: same commands, same exit codes, same safety warning.
const edgeZh = read('edge/README.md');
const edgeEn = read('edge/README.en.md');
for (const token of ['--robot-is-lying-down', '--once', '--record', '--samples', 'OUSIF_API_KEY', 'd1_readonly.py', 'x2_readonly.py', '| 0 |', '| 1 |', '| 2 |', '| 3 |']) {
  check(edgeZh.includes(token), `edge/README.md: shared token missing: ${token}`);
  check(edgeEn.includes(token), `edge/README.en.md: shared token missing: ${token}`);
}
check(edgeZh.includes('还没有在真实机器人上运行过'), 'edge/README.md: on-robot status missing');
check(edgeEn.includes('has run on a physical robot yet'), 'edge/README.en.md: on-robot status missing');
if (failures.length) {
  console.error(failures.map((item) => `FAIL ${item}`).join('\n'));
  process.exit(1);
}
console.log(`PASS bilingual robot adapter README: ${shared.length} shared tokens, examples, S4 and live-device safety semantics are aligned.`);
