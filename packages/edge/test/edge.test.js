// The checks of the edge agent package that need Node: its Python tests, the adapters in this repository, the verdicts of
// its validator against those of Ajv, and the whole way from a device to the connector, rehearsed with the example device.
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
const edge = path.join(root, 'packages/edge');
const schemas = path.join(edge, 'ousif_edge/schemas');
const templates = path.join(edge, 'ousif_edge/templates');
const example = path.join(templates, 'adapters/example');
const core = createRequire(path.join(root, 'packages/core/package.json')); // the specification is pinned once, by the core
const specification = path.dirname(core.resolve('@ousif/protocol-spec/package.json'));
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const formats = { 'device-profile': json(path.join(schemas, 'device-profile.schema.json')), binding: json(path.join(schemas, 'binding.schema.json')), 'device-state': json(path.join(schemas, 'device-state.schema.json')) };
const valid = Object.fromEntries(Object.entries(formats).map(([name, schema]) => [name, ajv.compile(schema)]));

const python = process.env.PYTHON || 'python3';
// CI must run these; a developer machine without Python skips them.
const skip = spawnSync(python, ['--version']).status === 0 || process.env.CI ? false : `${python} is not installed`;
const run = (args, env = {}) => spawnSync(python, args, { encoding: 'utf8', timeout: 300_000, env: { ...process.env, PYTHONPATH: edge, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', ...env } });
const list = (folder, ending) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith(ending)).sort() : []);
const vendorsIn = (folder) => fs.readdirSync(path.join(folder, 'adapters')).filter((name) => fs.existsSync(path.join(folder, 'adapters', name, 'edge'))).sort();
const documents = (folder, kind, ending) => vendorsIn(folder).flatMap((vendor) => list(path.join(folder, 'adapters', vendor, kind), ending).map((name) => json(path.join(folder, 'adapters', vendor, kind, name))));

test('unit tests of the package', { skip }, () => {
  const result = run(['-m', 'unittest', 'discover', '-s', path.join(edge, 'test')]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Ran [1-9]\d* tests?/);
});

// The unit tests of the example vendor run with the tests of the package, on a copy that `ousif-edge example` makes.
for (const [name, folder, more] of [['the adapters of this repository: unit tests, ', root, []], ['the example vendor that new adapters are copied from: ', templates, ['--no-tests']]]) {
  test(`${name}Profiles, bindings, configuration and state names`, { skip }, () => {
    const result = run(['-m', 'ousif_edge', 'check', '--dir', folder, ...more]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    for (const vendor of vendorsIn(folder)) assert.match(result.stdout, new RegExp(`^${vendor}：通过`, 'm'));
  });
}

test('the package carries the Device Profile schema of the pinned specification and the version of its package.json', { skip }, () => {
  assert.deepEqual(formats['device-profile'], json(path.join(specification, 'schemas/device-profile.schema.json')), 'copy schemas/device-profile.schema.json from the pinned @ousif/protocol-spec');
  assert.equal(run(['-m', 'ousif_edge', '--version']).stdout.trim(), `ousif-edge ${json(path.join(edge, 'package.json')).version}`);
});

test('the package carries the licence and the notice of the repository', () => {
  for (const name of ['LICENSE', 'NOTICE']) assert.equal(fs.readFileSync(path.join(edge, name), 'utf8'), fs.readFileSync(path.join(root, name), 'utf8'), `copy ${name} from the root of the repository to packages/edge`);
});

test('the physical devices among the examples of the specification are the ones in this repository', () => {
  const here = documents(root, 'profiles', '.device-profile.json');
  const examples = list(path.join(specification, 'examples'), '.json').filter((name) => name.startsWith('device-profile.')).map((name) => json(path.join(specification, 'examples', name))).filter((profile) => profile.security.trust_state === 'TEST_UNTRUSTED');
  assert.ok(examples.length);
  for (const profile of examples) assert.deepEqual(here.find((own) => own.profile_id === profile.profile_id), profile);
});

test('every common state field has a bilingual name, a description and a unit in its name', () => {
  for (const [name, field] of Object.entries(formats['device-state'].properties)) {
    for (const key of ['title', 'description']) assert.equal(field[key].split(' / ').length, 2, `${name}: ${key} must be "中文 / English"`);
    const suffix = { '%': '_percent', V: '_v', A: '_a', '°C': '_c', m: '_m', '°': '_deg', rad: '_rad', 'm/s': '_m_s' }[field['x-unit']];
    if (field['x-unit']) assert.ok(name.endsWith(suffix), `${name}: the unit ${field['x-unit']} calls for the ending ${suffix}`);
  }
});

/** Every document that differs from the given one in one place: a part removed, a value of another kind, a part added. */
function* variants(document) {
  const others = (value) => (typeof value === 'string' ? [7, '', `${value}\n`, 'sim://x', 'TEST_UNTRUSTED', 'SIMULATED_UNTRUSTED'] : typeof value === 'number' ? ['7', -1, 100000, 1.5, true] : typeof value === 'boolean' ? [!value, 'true', 0] : value === null ? ['x'] : []);
  function* walk(node, replace) {
    if (Array.isArray(node)) {
      yield* [replace([]), replace([...node, node[0]]), replace(node.slice(1)), replace('x')];
      for (const [index, item] of node.entries()) yield* walk(item, (value) => replace(node.with(index, value)));
    } else if (node && typeof node === 'object') {
      yield* [replace({ ...node, unexpected: 1 }), replace('x'), replace([])];
      for (const [name, item] of Object.entries(node)) {
        const { [name]: _removed, ...rest } = node;
        yield replace(rest);
        yield* walk(item, (value) => replace({ ...node, [name]: value }));
      }
    } else {
      for (const other of others(node)) yield replace(other);
    }
  }
  yield* walk(document, (value) => value);
}

test('the validator of the package gives the verdicts of Ajv for every one-place change of every known document', { skip }, (t) => {
  const state = JSON.parse(run([path.join(example, 'edge/rover_readonly.py'), '--config', path.join(example, 'edge/config/rover.example.json'), '--once']).stdout);
  const known = {
    'device-profile': [...list(path.join(specification, 'examples'), '.json').filter((name) => name.startsWith('device-profile.')).map((name) => json(path.join(specification, 'examples', name))), ...documents(root, 'profiles', '.device-profile.json'), ...documents(templates, 'profiles', '.device-profile.json')],
    binding: [...documents(root, 'bindings', '.binding.json'), ...documents(templates, 'bindings', '.binding.json')],
    'device-state': [state, { position: { latitude: 22.5, longitude: 113.9, altitude_m: 12 }, heading_deg: 90, charging: true, control_mode: 3, joint_positions_rad: [0.1, 0.2] }],
  };
  const cases = Object.entries(known).flatMap(([format, originals]) => originals.flatMap((original) => [original, ...variants(original)].map((document) => ({ format, document }))));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-verdicts-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.writeFileSync(path.join(folder, 'cases.json'), JSON.stringify(cases));
  const result = run(['-c', 'import json, sys\nfrom ousif_edge.checks import schema\nprint(json.dumps([not schema(case["format"]).problems(case["document"]) for case in json.load(open(sys.argv[1], encoding="utf-8"))]))', path.join(folder, 'cases.json')]);
  assert.equal(result.status, 0, result.stderr);
  const verdicts = JSON.parse(result.stdout);
  const expected = cases.map(({ format, document }) => valid[format](document));
  assert.ok(cases.length > 2000 && expected.filter(Boolean).length > 20 && expected.filter((fits) => !fits).length > 1000, `${cases.length} cases, ${expected.filter(Boolean).length} of them valid`);
  const differing = cases.map((item, index) => ({ ...item, ajv: expected[index], package: verdicts[index] })).filter((item) => item.ajv !== item.package);
  assert.deepEqual(differing.slice(0, 3), [], `${differing.length} of ${cases.length} verdicts differ`);
});

test('npm run new-adapter creates the files of a new vendor in the repository it is run for', { skip }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-new-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const create = (...names) => spawnSync(process.execPath, [path.join(edge, 'scripts/ousif-edge.mjs'), 'new', ...names], { encoding: 'utf8', env: { ...process.env, OUSIF_REPOSITORY: folder } });
  const created = create('acme', 'scout-pro');
  assert.equal(created.status, 0, created.stderr);
  assert.equal(JSON.parse(run([path.join(folder, 'adapters/acme/edge/scout_pro_readonly.py'), '--config', path.join(folder, 'adapters/acme/edge/config/scout-pro.example.json'), '--once']).stdout).battery_percent, 82);
  assert.equal(create('acme', 'scout-pro').status, 1, 'nothing is overwritten');
});

// A real connector process that accepts physical devices, as the one of a lab does. Returns its address.
async function connector(t, env = {}) {
  const server = path.join(root, 'packages/core/src/server.js');
  const child = spawn(process.execPath, ['--input-type=module', '-e', `const { server } = await import(${JSON.stringify(server)}); server.listening || await new Promise((r) => server.once('listening', r)); console.log('PORT=' + server.address().port);`], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', OUSIF_DB: ':memory:', OUSIF_ALLOW_LIVE: 'true', OUSIF_API_KEY: 'lab-key', OUSIF_ADAPTER_PATHS: '', ...env },
  });
  t.after(() => child.kill());
  let output = '';
  while (!/PORT=\d+/.test(output)) output += (await once(child.stdout, 'data'))[0];
  return `http://127.0.0.1:${output.match(/PORT=(\d+)/)[1]}`;
}

test('devices of a vendor without code in the connector are shown online, whatever their interface, and every command to them is refused', { skip }, async (t) => {
  const url = await connector(t);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-edge-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const call = (route, options = {}) => fetch(`${url}/connector/v1/demo${route}`, { ...options, headers: { 'X-API-Key': 'lab-key', 'Content-Type': 'application/json' } }).then(async (response) => ({ status: response.status, ...(await response.json()) }));

  // One model of the example vendor for each kind of interface: a vendor SDK, MAVLink, VDA 5050 and ROS 2. Each reads its stand-in.
  for (const [model, kind, name] of [['rover', 'UGV', 'Rover'], ['drone', 'UAV', 'Drone'], ['agv', 'AGV', 'AGV'], ['helper', 'SERVICE_ROBOT', 'Helper']]) {
    const config = { ...json(path.join(example, `edge/config/${model}.example.json`)), connector_url: url, profile: path.join(example, `profiles/${model}.device-profile.json`), report_interval_ms: 20 };
    if (model === 'rover') config.rover.sdk_path = path.join(example, 'edge/fake_sdk');
    const file = path.join(folder, `${model}.json`);
    fs.writeFileSync(file, JSON.stringify(config));
    const result = run([path.join(example, `edge/${model}_readonly.py`), '--config', file, '--samples', '3'], { OUSIF_API_KEY: 'lab-key' });
    assert.equal(result.status, 0, result.stderr + result.stdout);

    const device = (await call('/devices')).data.find((item) => item.device_id === `example-${model}-lab-01`);
    assert.deepEqual([device.vendor, device.model, device.device_class, device.simulation, device.access, device.health], ['EXAMPLE', name, kind, false, 'READ_ONLY', 'ONLINE'], model);
    assert.ok(valid['device-state'](device.telemetry), `${model}: ${ajv.errorsText(valid['device-state'].errors)}`);
    assert.ok(device.telemetry.warnings.includes('SIMULATED_SOURCE'), `${model}: a state that comes from a stand-in says so`);
    for (const property of json(config.profile).capabilities.properties) assert.ok(property in device.telemetry, `${model}: ${property} is in the Profile and was not reported`);
    const stop = await call('/tasks', { method: 'POST', body: JSON.stringify({ device_id: device.device_id, action: 'safety.stop', issuer: 'operator' }) });
    assert.deepEqual([stop.status, stop.error.code], [409, 'LIVE_CONTROL_UNAVAILABLE'], model);
  }
});

test('ousif-edge verify goes through stages 0 and 1 with a real connector process: a rehearsal with a stand-in, then a device whose cable a person pulls', { skip }, async (t) => {
  const url = await connector(t, { OUSIF_LIVE_OFFLINE_AFTER_MS: '1500' }); // a lab connector waits 15 seconds; the test does not
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-verify-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  assert.equal(run(['-m', 'ousif_edge', 'example', '--dir', folder]).status, 0);
  const program = path.join(folder, 'adapters/example/edge/rover_readonly.py');
  const config = path.join(folder, 'adapters/example/edge/config/rover.example.json');
  fs.writeFileSync(config, JSON.stringify({ ...json(config), connector_url: url, report_interval_ms: 100 }));
  const env = { ...process.env, PYTHONPATH: edge, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', OUSIF_API_KEY: 'lab-key' };
  const command = (report) => ['-u', '-m', 'ousif_edge', 'verify', program, '--config', config, '--minutes', '0.03', '--report', path.join(folder, report), '--operator', 'test'];
  const results = (report) => Object.fromEntries(json(path.join(folder, report, 'report.json')).checks.map((check) => [check.id, check.result]));
  const passed = (numbers) => Object.fromEntries(numbers.map((number) => [number, 'PASS']));
  const numbers = ['S0-01', 'S0-02', 'S0-03', 'S0-04', 'S1-01', 'S1-02', 'S1-03', 'S1-04', 'S1-05', 'S1-06', 'S1-07', 'S1-08', 'S1-09', 'S1-10'];

  // With the stand-in for the SDK every check that a program can do passes, and the result is a rehearsal all the same.
  const rehearsal = spawnSync(python, command('rehearsal'), { encoding: 'utf8', timeout: 120_000, env, input: '' });
  assert.equal(rehearsal.status, 3, rehearsal.stdout + rehearsal.stderr);
  assert.deepEqual(results('rehearsal'), { ...passed(numbers), 'S1-03': 'SIMULATED', 'S1-08': 'NOT_APPLICABLE', 'S1-09': 'NOT_APPLICABLE' });
  assert.deepEqual([json(path.join(folder, 'rehearsal/report.json')).result, json(path.join(folder, 'rehearsal/report.json')).source], ['REHEARSAL', 'SIMULATED']);

  // What the SDK of a vendor looks like to the agent: no mark of a stand-in, and a connection that is lost while the file exists.
  const sdk = path.join(folder, 'adapters/example/edge/fake_sdk/example_sdk.py');
  const cable = path.join(folder, 'adapters/example/edge/fake_sdk/unplugged');
  const vendor = fs.readFileSync(sdk, 'utf8').replace('SIMULATED = True', 'SIMULATED = False').replace('return STATE["connected"]', 'return not __import__("pathlib").Path(__file__).with_name("unplugged").exists()');
  assert.ok(!vendor.includes('SIMULATED = True') && vendor.includes('unplugged'));
  fs.writeFileSync(sdk, vendor);
  const verify = spawn(python, command('device'), { stdio: ['pipe', 'pipe', 'pipe'], env });
  let said = '';
  const done = { watching: false, pulled: false, plugged: false };
  for (const stream of [verify.stdout, verify.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (text) => {
      said += text;
      if (!done.watching && said.includes('准备好后按回车')) { done.watching = true; verify.stdin.write('\n'); }
      if (!done.pulled && said.includes('断开之后按回车')) { done.pulled = true; fs.writeFileSync(cable, ''); verify.stdin.write('\n'); }
      if (!done.plugged && said.includes('接好之后按回车')) { done.plugged = true; fs.rmSync(cable); verify.stdin.write('\n'); }
    });
  }
  const timer = setTimeout(() => verify.kill(), 120_000);
  const [status] = await once(verify, 'exit');
  clearTimeout(timer);
  // Everything passed with a device; only the ten minutes of stage 1 are missing, which no test waits for.
  assert.equal(status, 3, said);
  assert.deepEqual(results('device'), passed(numbers), said);
  const report = json(path.join(folder, 'device/report.json'));
  assert.deepEqual([report.result, report.source, report.rehearsal.length, report.connector.simulation_only, report.reporting.interruptions], ['REHEARSAL', 'DEVICE', 1, false, 0]);
  assert.deepEqual(done, { watching: true, pulled: true, plugged: true });
  const text = fs.readFileSync(path.join(folder, 'device/report.md'), 'utf8');
  assert.match(text, /\| S1-05 \| 停止指令被拒绝 \| POST \/tasks 返回 409 LIVE_CONTROL_UNAVAILABLE \| 通过 \| 返回 409 LIVE_CONTROL_UNAVAILABLE \|/);
  assert.ok(!(text + JSON.stringify(report)).includes('lab-key'), 'the access key is not in the report');
});
