// The edge agents are Python programs. This runs their own tests, then both agents against a real connector process.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const adapter = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const edge = path.join(adapter, 'edge');
const python = process.env.PYTHON || 'python3';
const version = spawnSync(python, ['--version'], { encoding: 'utf8' });
// CI must run these; a developer machine without Python skips them.
const skip = version.status === 0 || process.env.CI ? false : `${python} is not installed`;
const run = (args, env = {}) => spawnSync(python, args, { encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', ...env } });

test('edge agent unit tests', { skip }, () => {
  const result = run(['-m', 'unittest', 'discover', '-s', path.join(edge, 'test')]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Ran 12 tests/);
});

test('both edge agents report to a connector that then shows the robots online and refuses to command them', { skip }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-edge-'));
  const server = path.resolve(adapter, '../../packages/core/src/server.js');
  const child = spawn(process.execPath, ['--input-type=module', '-e', `const { server } = await import(${JSON.stringify(server)}); server.listening || await new Promise((r) => server.once('listening', r)); console.log('PORT=' + server.address().port);`], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', OUSIF_DB: ':memory:', OUSIF_ALLOW_LIVE: 'true', OUSIF_API_KEY: 'lab-key',
      OUSIF_ADAPTER_PATHS: ['agibot-aimrt.js', 'agibot-d1-ultra.js'].map((file) => path.join(adapter, 'src', file)).join(path.delimiter) },
  });
  t.after(() => { child.kill(); fs.rmSync(folder, { recursive: true, force: true }); });
  let output = '';
  while (!/PORT=\d+/.test(output)) output += (await once(child.stdout, 'data'))[0];
  const url = `http://127.0.0.1:${output.match(/PORT=(\d+)/)[1]}`;

  for (const machine of ['x86_64', 'aarch64']) {
    fs.mkdirSync(path.join(folder, 'sdk', machine), { recursive: true });
    fs.copyFileSync(path.join(edge, 'test/fakes/mc_sdk_zsl_1_py.py'), path.join(folder, 'sdk', machine, 'mc_sdk_zsl_1_py.py'));
  }
  const config = (name) => {
    const value = JSON.parse(fs.readFileSync(path.join(edge, 'config', `${name}.example.json`), 'utf8'));
    Object.assign(value, { connector_url: url, profile: path.join(adapter, 'profiles', `${name}.device-profile.json`), report_interval_ms: 20 });
    if (value.d1) value.d1.sdk_lib = path.join(folder, 'sdk');
    const file = path.join(folder, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const env = { OUSIF_API_KEY: 'lab-key', PYTHONPATH: path.join(edge, 'test/fakes/ros') };
  const d1 = [path.join(edge, 'd1_readonly.py'), '--config', config('d1-ultra')];
  const x2 = [path.join(edge, 'x2_readonly.py'), '--config', config('x2-ultra')];

  const unconfirmed = run([...d1, '--samples', '1'], env);
  assert.equal(unconfirmed.status, 2);
  assert.match(unconfirmed.stderr, /--robot-is-lying-down/);
  const noKey = run([...x2, '--samples', '1'], { ...env, OUSIF_API_KEY: '' });
  assert.equal(noKey.status, 2);
  assert.match(noKey.stderr, /OUSIF_API_KEY/);
  const once1 = run([...x2, '--once'], { ...env, OUSIF_API_KEY: '' });
  assert.equal(JSON.parse(once1.stdout).battery_percent, 88, once1.stderr);

  for (const [args, extra] of [[d1, ['--robot-is-lying-down']], [x2, []]]) {
    const result = run([...args, ...extra, '--samples', '3'], env);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /共上报 3 次/);
  }

  const call = (route, options = {}) => fetch(`${url}/connector/v1/demo${route}`, { ...options, headers: { 'X-API-Key': 'lab-key', 'Content-Type': 'application/json' } }).then(async (response) => ({ status: response.status, ...(await response.json()) }));
  const devices = Object.fromEntries((await call('/devices')).data.map((device) => [device.device_id, device]));
  for (const [id, battery] of [['d1-ultra-lab-01', 76], ['x2-ultra-lab-01', 88]]) {
    assert.equal(devices[id].simulation, false);
    assert.equal(devices[id].access, 'READ_ONLY');
    assert.equal(devices[id].health, 'ONLINE');
    assert.equal(devices[id].telemetry.battery_percent, battery);
    const stop = await call('/tasks', { method: 'POST', body: JSON.stringify({ device_id: id, action: 'safety.stop', issuer: 'operator' }) });
    assert.deepEqual([stop.status, stop.error.code], [409, 'LIVE_CONTROL_UNAVAILABLE']);
  }
});
