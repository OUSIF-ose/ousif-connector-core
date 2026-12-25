// The VDA 5050 reader against a real MQTT broker, aedes. The other tests use the stand-in broker of the package, which
// was written by the same hand as the MQTT client of the reader; here the client meets an implementation of someone else.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Aedes } from 'aedes';

const edge = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const example = path.join(edge, 'ousif_edge/templates/adapters/example');
const python = process.env.PYTHON || 'python3';
const skip = spawnSync(python, ['--version']).status === 0 || process.env.CI ? false : `${python} is not installed`;
const environment = { ...process.env, PYTHONPATH: edge, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' };

/** Runs a Python program without blocking this process, which is the broker. */
async function run(args, env = {}) {
  const child = spawn(python, args, { env: { ...environment, ...env } });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => { stdout += data; });
  child.stderr.on('data', (data) => { stderr += data; });
  const [status] = await once(child, 'close');
  return { status, stdout, stderr };
}

for (const [version, topic] of [['2.1.0', 'uagv/v2/EXAMPLE/agv-01'], ['3.0.1', 'vda5050/v3/EXAMPLE/agv-01']]) {
  test(`VDA 5050 ${version}: the reader takes the state of a vehicle from a real broker, subscribes only and obeys the vehicle's last will`, { skip }, async (t) => {
    const accounts = { lab: 'secret' };
    const broker = await Aedes.createBroker();
    broker.authenticate = (_client, username, password, done) => {
      if (accounts[username] === password?.toString()) return done(null, true);
      done(Object.assign(new Error('bad user name or password'), { returnCode: 4 }), false);
    };
    const subscribed = [];
    const publishedByClients = [];
    broker.on('subscribe', (subscriptions) => subscribed.push(...subscriptions.map((item) => `${item.topic}@${item.qos}`)));
    broker.on('publish', (packet, client) => { if (client) publishedByClients.push(packet.topic); });
    const server = net.createServer(broker.handle);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ousif-vda-'));
    let timer;
    t.after(async () => { clearInterval(timer); fs.rmSync(folder, { recursive: true, force: true }); server.close(); await new Promise((done) => broker.close(done)); });

    // What the stand-in vehicle of the package would publish, sent through the real broker; the state is large on purpose.
    const made = await run(['-c', `import json; from ousif_edge.sim.vda5050 import Broker
b = Broker(${JSON.stringify(version)}); v = b.vehicle; v.silent = True
v.values = {"information": [{"infoType": "filler", "infoLevel": "INFO", "infoDescription": "x" * 300} for _ in range(80)]}
print(json.dumps({"state": v.state(), "connection": json.loads(b.retained[v.topic + "/connection"])})); b.close()`]);
    assert.equal(made.status, 0, made.stderr);
    const { state, connection } = JSON.parse(made.stdout);
    assert.ok(JSON.stringify(state).length > 16384, 'the length of the packet takes three bytes');
    const publish = (kind, message, retain = false) => new Promise((done) => broker.publish({ topic: `${topic}/${kind}`, payload: Buffer.from(JSON.stringify(message)), qos: retain ? 1 : 0, retain }, done));
    await publish('connection', connection, true);
    timer = setInterval(() => publish('state', state), 200);

    const config = { ...JSON.parse(fs.readFileSync(path.join(example, 'edge/config/agv.example.json'), 'utf8')), profile: path.join(example, 'profiles/agv.device-profile.json') };
    config.agv = { ...config.agv, simulate: false, broker: `mqtt://127.0.0.1:${server.address().port}`, topic, connect_timeout_s: 10 };
    const file = path.join(folder, 'agv.json');
    fs.writeFileSync(file, JSON.stringify(config));
    const reader = [path.join(example, 'edge/agv_readonly.py'), '--config', file, '--once'];

    const refused = await run(reader, { OUSIF_MQTT_USERNAME: 'lab', OUSIF_MQTT_PASSWORD: 'wrong' });
    assert.equal(refused.status, 2, refused.stderr);
    assert.match(refused.stderr, /用户名或密码不对/);

    const account = { OUSIF_MQTT_USERNAME: 'lab', OUSIF_MQTT_PASSWORD: 'secret' };
    const read = await run(reader, account);
    assert.equal(read.status, 0, read.stderr);
    const reported = JSON.parse(read.stdout);
    assert.deepEqual([reported.battery_percent, reported.battery_voltage_v, reported.control_mode, reported.emergency_stop, reported.example_map_id], [64, 25.1, 'AUTOMATIC', false, 'hall-1']);
    assert.deepEqual(reported.warnings, [], 'the state comes from a broker, not from the stand-in of the package');
    assert.match(read.stderr, /状态字段与通用字段表和 Profile 一致/);
    assert.deepEqual(subscribed.slice(-3), ['state', 'connection', 'visualization'].map((kind) => `${topic}/${kind}@0`));
    assert.deepEqual(publishedByClients, [], 'the reader published nothing');

    // The vehicle loses its connection: the broker publishes its last will, and the reader stops reporting a state.
    const broken = version.startsWith('3') ? 'CONNECTION_BROKEN' : 'CONNECTIONBROKEN';
    await publish('connection', { ...connection, connectionState: broken }, true);
    const lost = await run(reader, account);
    assert.equal(lost.status, 3, lost.stdout + lost.stderr);
    assert.match(lost.stderr, new RegExp(`连接状态是 ${broken}`));
    assert.deepEqual(publishedByClients, []);
  });
}
