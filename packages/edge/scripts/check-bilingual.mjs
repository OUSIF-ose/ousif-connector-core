// The Chinese and English README of the shared part and of the example have the same structure, commands and names.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const failures = [];
const count = (text, pattern) => (text.match(pattern) || []).length;
const commands = (text) => [...text.matchAll(/^```bash\n([\s\S]*?)^```/gm)].map(([, code]) => code.split('\n').map((line) => line.replace(/(^|\s+)#\s.*$/, '').trim()).filter(Boolean));
const names = (text) => [...new Set([...text.matchAll(/`([^`\n]+)`/g)].map(([, name]) => name).filter((name) => /^[\w./@-]+(\(\))?$/.test(name)))].sort();
for (const folder of ['packages/edge', 'packages/edge/ousif_edge/templates/adapters/example']) {
  const zh = fs.readFileSync(path.join(root, folder, 'README.md'), 'utf8').split('<!-- OUSIF-ENGLISH-SECTION -->')[0];
  const en = fs.readFileSync(path.join(root, folder, 'README.en.md'), 'utf8');
  const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) failures.push(`${folder}/README.md and README.en.md: ${what} differ\n  zh ${JSON.stringify(a)}\n  en ${JSON.stringify(b)}`); };
  for (const [what, pattern] of [['sections', /^## /gm], ['table rows', /^\|/gm]]) same(what, count(zh, pattern), count(en, pattern));
  same('names in code style', names(zh), names(en));
  const secret = (list) => list.map((block) => block.map((line) => line.replace(/(OUSIF_API_KEY=)\S+/, '$1…')));
  same('commands', secret(commands(zh)), secret(commands(en)));
  if (!en.includes('working source of truth')) failures.push(`${folder}/README.en.md: source-of-truth statement missing`);
}
if (failures.length) {
  console.error(failures.map((item) => `FAIL ${item}`).join('\n'));
  process.exit(1);
}
console.log('PASS bilingual edge README: the shared part and the example have the same structure, commands and names.');
