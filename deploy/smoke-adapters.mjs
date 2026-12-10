import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = process.argv[2];
if (!directory) throw new Error('Usage: node smoke-adapters.mjs <packaged-adapter-directory>');
const expected = new Set(['dji-cloud', 'meituan-delivery', 'agibot-aimrt', 'agibot-d1-ultra']);
for (const file of fs.readdirSync(directory).filter((name) => name.endsWith('.js'))) {
  const module = await import(pathToFileURL(path.resolve(directory, file)).href);
  if (typeof module.createAdapter !== 'function') throw new Error(`${file}: createAdapter export missing`);
  const adapter = module.createAdapter();
  if (!expected.has(adapter.manifest.id) || adapter.manifest.live !== false) throw new Error(`${file}: invalid identity or live flag`);
  await adapter.initialize();
  const health = await adapter.healthCheck();
  if (!health || health.live !== false) throw new Error(`${file}: simulation health check failed`);
  console.log(`PACKAGED_ADAPTER_OK ${adapter.manifest.id}`);
}
