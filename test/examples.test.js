import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.dirname(coreRoot);
const port = 19091;
const apiRoot = `http://127.0.0.1:${port}/connector/v1/demo`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('D1 and X2 example clients run against the real HTTP API', async (t) => {
  const server = spawn(process.execPath, ['src/server.js'], {
    cwd: coreRoot,
    env: {
      ...process.env, PORT: String(port), OUSIF_DB: ':memory:', OUSIF_SIMULATION_DELAY_MS: '50',
      OUSIF_ADAPTER_PATHS: [
        path.join(root, 'ousif-adapter-robot/src/index.js'),
        path.join(root, 'ousif-adapter-robot/src/agibot-d1-ultra.js'),
      ].join(path.delimiter),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverErrors = '';
  server.stderr.on('data', (chunk) => { serverErrors += chunk.toString(); });
  t.after(() => { if (!server.killed) server.kill('SIGTERM'); });
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try { ready = (await fetch(`http://127.0.0.1:${port}/healthz`)).ok; } catch {}
    if (ready) break;
    await wait(100);
  }
  assert.equal(ready, true, serverErrors);
  const d1 = await exec(process.execPath, ['examples/d1-teleop-client.mjs'], {
    cwd: path.join(root, 'ousif-adapter-robot'), env: { ...process.env, OUSIF_API_ROOT: apiRoot }, timeout: 15000,
  });
  assert.match(d1.stdout, /SESSION teleop_/);
  assert.match(d1.stdout, /simulated teleoperation stopped/);
  const x2 = await exec(process.execPath, ['examples/x2-remote-guide-client.mjs'], {
    cwd: path.join(root, 'ousif-adapter-robot'), env: { ...process.env, OUSIF_API_ROOT: apiRoot }, timeout: 15000,
  });
  for (const action of ['GUIDE.START', 'GUIDE.PAUSE', 'GUIDE.RESUME', 'GUIDE.STOP', 'SPEECH.PLAY']) assert.match(x2.stdout, new RegExp(action.replace('.', '\\.')));
  assert.match(x2.stdout, /no joystick/);
  const response = await fetch(`${apiRoot}/audit`);
  const audit = (await response.json()).data;
  assert.ok(audit.some((item) => item.event_type === 'TELEOP_SESSION_CREATED'));
  assert.ok(audit.some((item) => item.event_type === 'TELEOP_SESSION_RELEASED'));
  assert.equal(serverErrors, '');
});
