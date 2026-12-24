// The same checks for every vendor: the Python tests, the files of each adapter, and the whole way from a device to the
// connector, rehearsed with the example device.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const core = createRequire(path.join(root, 'packages/core/package.json')); // the specification is pinned once, by the core
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validProfile = ajv.compile(core('@ousif/protocol-spec/schemas/device-profile.schema.json'));
const validBinding = ajv.compile(json(path.join(root, 'packages/edge/binding.schema.json')));
const stateSchema = json(path.join(root, 'packages/edge/device-state.schema.json'));
const validState = ajv.compile(stateSchema);

const python = process.env.PYTHON || 'python3';
// CI must run these; a developer machine without Python skips them.
const skip = spawnSync(python, ['--version']).status === 0 || process.env.CI ? false : `${python} is not installed`;
const run = (args, env = {}) => spawnSync(python, args, { encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', ...env } });
const unitTests = (folder) => {
  const result = run(['-m', 'unittest', 'discover', '-s', folder]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Ran [1-9]\d* tests?/);
};
const vendorsIn = (folder) => fs.readdirSync(path.join(folder, 'adapters')).filter((name) => fs.existsSync(path.join(folder, 'adapters', name, 'edge'))).sort();
const list = (folder, ending) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith(ending)).sort() : []);
const files = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.endsWith('.pyc')).map((entry) => path.join(entry.parentPath, entry.name));

/** What is wrong with the files of one vendor, in words for the engineer who wrote them. */
function problemsOf(folder, vendor) {
  const adapter = path.join(folder, 'adapters', vendor);
  const problems = [];
  const check = (condition, message) => { if (!condition) problems.push(message); };
  const known = (name) => name in stateSchema.properties || name.startsWith(`${vendor}_`);
  const programs = list(path.join(adapter, 'edge'), '_readonly.py').map((name) => fs.readFileSync(path.join(adapter, 'edge', name), 'utf8'));
  const mapped = new Set();
  for (const name of list(path.join(adapter, 'bindings'), '.binding.json')) {
    const binding = json(path.join(adapter, 'bindings', name));
    check(validBinding(binding), `bindings/${name}: ${ajv.errorsText(validBinding.errors)}`);
    for (const { ousif } of binding.state ?? []) {
      mapped.add(ousif);
      check(known(ousif), `bindings/${name}: ${ousif} is neither a common state field nor starts with ${vendor}_`);
    }
  }
  const profiles = list(path.join(adapter, 'profiles'), '.device-profile.json');
  check(profiles.length, 'profiles/: no *.device-profile.json');
  for (const name of profiles) {
    const profile = json(path.join(adapter, 'profiles', name));
    const model = name.replace(/\.device-profile\.json$/, '');
    if (!validProfile(profile)) { problems.push(`profiles/${name}: ${ajv.errorsText(validProfile.errors)}`); continue; }
    check(profile.security.trust_state === 'TEST_UNTRUSTED', `profiles/${name}: must describe a physical test device`);
    check(profile.profile_id.startsWith(`${vendor}-`), `profiles/${name}: profile_id must start with ${vendor}-`);
    for (const property of profile.capabilities.properties) {
      check(known(property), `profiles/${name}: ${property} is neither a common state field nor starts with ${vendor}_`);
      check(mapped.has(property), `profiles/${name}: ${property} is in no binding file`);
    }
    const program = programs.find((text) => text.includes(`profile_id = "${profile.profile_id}"`));
    check(program, `edge/: no *_readonly.py has profile_id = "${profile.profile_id}"`);
    check(profile.interfaces.adapter_id === (program?.match(/^ {4}adapter_id = "([^"]+)"/m)?.[1] ?? 'ousif-edge-readonly'), `profiles/${name}: adapter_id differs from the agent's`);
    const config = path.join(adapter, 'edge/config', `${model}.example.json`);
    check(fs.existsSync(config) && path.basename(json(config).profile) === name, `edge/config/${model}.example.json: missing, or its profile is not ${name}`);
  }
  if (vendor !== 'example') {
    for (const file of files(adapter)) {
      const line = fs.readFileSync(file, 'utf8').split('\n').findIndex((text) => text.includes('TODO'));
      check(line < 0, `${path.relative(adapter, file)}:${line + 1}: TODO of the template is still open`);
    }
  }
  return problems;
}

test('unit tests of the shared library', { skip }, () => unitTests(path.join(root, 'packages/edge/test')));

for (const vendor of vendorsIn(root)) {
  test(`${vendor}: unit tests of the edge agents`, { skip }, () => unitTests(path.join(root, 'adapters', vendor, 'edge/test')));
  test(`${vendor}: Profiles, bindings and configuration follow the common format`, () => assert.deepEqual(problemsOf(root, vendor), []));
}

test('the physical devices among the examples of the specification are the ones in this repository', () => {
  const folder = path.dirname(core.resolve('@ousif/protocol-spec/package.json'));
  const here = vendorsIn(root).flatMap((vendor) => list(path.join(root, 'adapters', vendor, 'profiles'), '.device-profile.json').map((name) => json(path.join(root, 'adapters', vendor, 'profiles', name))));
  const examples = list(path.join(folder, 'examples'), '.json').filter((name) => name.startsWith('device-profile.')).map((name) => json(path.join(folder, 'examples', name))).filter((profile) => profile.security.trust_state === 'TEST_UNTRUSTED');
  assert.ok(examples.length);
  for (const example of examples) assert.deepEqual(here.find((profile) => profile.profile_id === example.profile_id), example);
});

test('every common state field has a bilingual name, a description and a unit in its name', () => {
  for (const [name, field] of Object.entries(stateSchema.properties)) {
    for (const key of ['title', 'description']) assert.equal(field[key].split(' / ').length, 2, `${name}: ${key} must be "中文 / English"`);
    const suffix = { '%': '_percent', V: '_v', A: '_a', '°C': '_c', m: '_m', '°': '_deg', rad: '_rad', 'm/s': '_m_s' }[field['x-unit']];
    if (field['x-unit']) assert.ok(name.endsWith(suffix), `${name}: the unit ${field['x-unit']} calls for the ending ${suffix}`);
  }
});

test('a new vendor starts from a working copy whose open points are listed', { skip }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-new-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.cpSync(path.join(root, 'adapters/example'), path.join(folder, 'adapters/example'), { recursive: true });
  fs.cpSync(path.join(root, 'packages/edge'), path.join(folder, 'packages/edge'), { recursive: true });
  const create = (...names) => spawnSync(process.execPath, [path.join(root, 'packages/edge/scripts/new-adapter.mjs'), ...names], { encoding: 'utf8', env: { ...process.env, OUSIF_REPOSITORY: folder } });

  const created = create('acme', 'scout-pro');
  assert.equal(created.status, 0, created.stderr);
  const adapter = path.join(folder, 'adapters/acme');
  assert.deepEqual(files(adapter).filter((file) => /example|rover/i.test(`${file}\n${fs.readFileSync(file, 'utf8')}`.replaceAll('.example.json', ''))), [], 'nothing of the example is left');
  unitTests(path.join(adapter, 'edge/test'));
  const agent = [path.join(adapter, 'edge/scout_pro_readonly.py'), '--config', path.join(adapter, 'edge/config/scout-pro.example.json')];
  assert.equal(JSON.parse(run([...agent, '--once']).stdout).battery_percent, 82);
  const unfinished = run([...agent, '--samples', '1'], { OUSIF_API_KEY: 'lab-key' });
  assert.equal(unfinished.status, 2, 'a Profile with open points does not register a device');
  assert.match(unfinished.stderr, /integration\.onsite_stop/);
  const open = problemsOf(folder, 'acme');
  assert.ok(open.length >= 4 && open.every((problem) => problem.includes('TODO')), open.join('\n'));

  assert.equal(create('acme', 'scout-pro').status, 1, 'nothing is overwritten');
  assert.equal(create('acme', 'm2').status, 0, 'a further model of the same vendor');
  unitTests(path.join(adapter, 'edge/test'));
  for (const names of [['Acme', 'r2'], ['acme-robotics', 'r2'], ['acme', '2r'], ['example', 'r2'], ['acme']]) assert.equal(create(...names).status, 1, names.join(' '));
});

test('a device of a vendor without code in the connector is shown online, and every command to it is refused', { skip }, async (t) => {
  const server = path.join(root, 'packages/core/src/server.js');
  const child = spawn(process.execPath, ['--input-type=module', '-e', `const { server } = await import(${JSON.stringify(server)}); server.listening || await new Promise((r) => server.once('listening', r)); console.log('PORT=' + server.address().port);`], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', OUSIF_DB: ':memory:', OUSIF_ALLOW_LIVE: 'true', OUSIF_API_KEY: 'lab-key', OUSIF_ADAPTER_PATHS: '' },
  });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-edge-'));
  t.after(() => { child.kill(); fs.rmSync(folder, { recursive: true, force: true }); });
  let output = '';
  while (!/PORT=\d+/.test(output)) output += (await once(child.stdout, 'data'))[0];
  const url = `http://127.0.0.1:${output.match(/PORT=(\d+)/)[1]}`;

  const example = path.join(root, 'adapters/example');
  const config = { ...json(path.join(example, 'edge/config/rover.example.json')), connector_url: url, profile: path.join(example, 'profiles/rover.device-profile.json'), report_interval_ms: 20 };
  config.rover.sdk_path = path.join(example, 'edge/fake_sdk');
  const file = path.join(folder, 'rover.json');
  fs.writeFileSync(file, JSON.stringify(config));
  const result = run([path.join(example, 'edge/rover_readonly.py'), '--config', file, '--samples', '3'], { OUSIF_API_KEY: 'lab-key' });
  assert.equal(result.status, 0, result.stderr + result.stdout);

  const call = (route, options = {}) => fetch(`${url}/connector/v1/demo${route}`, { ...options, headers: { 'X-API-Key': 'lab-key', 'Content-Type': 'application/json' } }).then(async (response) => ({ status: response.status, ...(await response.json()) }));
  const device = (await call('/devices')).data.find((item) => item.device_id === 'example-rover-lab-01');
  assert.deepEqual([device.vendor, device.model, device.simulation, device.access, device.health], ['EXAMPLE', 'Rover', false, 'READ_ONLY', 'ONLINE']);
  assert.ok(validState(device.telemetry), ajv.errorsText(validState.errors));
  const stop = await call('/tasks', { method: 'POST', body: JSON.stringify({ device_id: device.device_id, action: 'safety.stop', issuer: 'operator' }) });
  assert.deepEqual([stop.status, stop.error.code], [409, 'LIVE_CONTROL_UNAVAILABLE']);
});
