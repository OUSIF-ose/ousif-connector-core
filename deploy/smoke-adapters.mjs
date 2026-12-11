import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Usage: node smoke-adapters.mjs <adapter-file-or-directory> [...]
// Each argument is an adapter module file, or a directory whose .js files are adapter modules.
const targets = process.argv.slice(2);
if (targets.length === 0) throw new Error('Usage: node smoke-adapters.mjs <adapter-file-or-directory> [...]');
const files = targets.flatMap((target) => {
  const resolved = path.resolve(target);
  if (!fs.existsSync(resolved)) throw new Error(`${target}: not found`);
  if (fs.statSync(resolved).isDirectory()) {
    return fs.readdirSync(resolved).filter((name) => name.endsWith('.js')).map((name) => path.join(resolved, name));
  }
  return [resolved];
});
const expected = new Set(['dji-cloud', 'meituan-delivery', 'agibot-aimrt', 'agibot-d1-ultra']);
for (const file of files) {
  const label = path.relative(process.cwd(), file);
  const module = await import(pathToFileURL(file).href);
  if (typeof module.createAdapter !== 'function') throw new Error(`${label}: createAdapter export missing`);
  const adapter = module.createAdapter();
  if (!expected.has(adapter.manifest.id) || adapter.manifest.live !== false) throw new Error(`${label}: invalid identity or live flag`);
  await adapter.initialize();
  const health = await adapter.healthCheck();
  if (!health || health.live !== false) throw new Error(`${label}: simulation health check failed`);
  console.log(`PACKAGED_ADAPTER_OK ${adapter.manifest.id}`);
}
