// The connector checks itself against the pinned OUSIF specification ("ousif.specVersion" in package.json).
// The specification repository never reads this code; the dependency only points from the implementation to the specification.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { mapLegacyTopicToBlueprint } from '../src/topic-migration.js';
import { VERSION } from '../src/version.js';

const require = createRequire(import.meta.url);
const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(coreRoot, 'package.json'), 'utf8'));
// OUSIF_SPEC_DIR may point at a local specification checkout while the specification is being revised;
// the version test below still requires it to be the pinned version.
const specRoot = process.env.OUSIF_SPEC_DIR
  ? path.resolve(process.env.OUSIF_SPEC_DIR)
  : path.dirname(require.resolve('@ousif/protocol-spec/package.json'));
const readSpec = (file) => fs.readFileSync(path.join(specRoot, file), 'utf8');
const specPackage = JSON.parse(readSpec('package.json'));
const openapi = YAML.parse(readSpec('openapi.yaml'), { uniqueKeys: true });

test('the connector uses the specification version it declares', () => {
  assert.equal(specPackage.name, '@ousif/protocol-spec');
  assert.equal(specPackage.version, pkg.ousif.specVersion);
  assert.equal(openapi.info.version, pkg.ousif.specVersion);
  assert.equal(VERSION, pkg.version);
});

test('every specified operation is routed and every route is specified', () => {
  const server = fs.readFileSync(path.join(coreRoot, 'src/server.js'), 'utf8');
  const routed = new Set(['GET /healthz']);
  for (const match of server.matchAll(/\['(GET|POST|PUT|PATCH|DELETE)',\s*'(\/[^']*)'/g)) {
    routed.add(`${match[1]} ${match[2].replace(/:([A-Za-z]+)/g, '{$1}')}`);
  }
  const specified = new Set();
  for (const [route, item] of Object.entries(openapi.paths)) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) if (item[method]) specified.add(`${method.toUpperCase()} ${route}`);
  }
  assert.deepEqual([...specified].filter((key) => !routed.has(key)), [], 'operations in the specification without a route');
  assert.deepEqual([...routed].filter((key) => !specified.has(key)), [], 'routes that the specification does not define');
});

// CR-012: the reference mapping must satisfy the specification's own mapping, messages and cases.
const mapping = JSON.parse(readSpec('mappings/cr012-topic-migration.json'));
const fixtures = JSON.parse(readSpec('examples/cr012/messages.json'));
const suite = JSON.parse(readSpec('examples/cr012/cases.json'));
const messageById = new Map(fixtures.messages.map((item) => [item.id, item]));

const hydrate = (testCase) => {
  const fixture = structuredClone(messageById.get(testCase.message));
  const input = {
    topic: testCase.topic || fixture.topic,
    device: fixture.device,
    envelope: fixture.envelope,
    mapping,
    now: Date.parse(testCase.now || suite.now),
    publish: testCase.publish === true,
  };
  Object.assign(input.device, testCase.device_patch || {});
  Object.assign(input.envelope, testCase.envelope_patch || {});
  Object.assign(input.envelope.source, testCase.source_patch || {});
  Object.assign(input.envelope.target, testCase.target_patch || {});
  for (const field of testCase.remove_envelope_fields || []) delete input.envelope[field];
  return { input, fixture };
};

for (const testCase of suite.cases) {
  test(`CR-012 ${testCase.id} ${testCase.purpose || testCase.expected_error}`, () => {
    const { input, fixture } = hydrate(testCase);
    if (testCase.expected_error) {
      assert.throws(() => mapLegacyTopicToBlueprint(input), (error) => error.code === testCase.expected_error);
      return;
    }
    const before = structuredClone(input.envelope);
    const result = mapLegacyTopicToBlueprint(input);
    assert.equal(result.target_topic, fixture.expected.target_topic);
    assert.equal(result.message_type, fixture.expected.message_type);
    assert.equal(result.route_mode, fixture.expected.route_mode);
    assert.equal(result.publication_allowed, false);
    assert.deepEqual(result.envelope, before);
    assert.equal(result.envelope.transaction_id, fixture.envelope.transaction_id);
    assert.equal(result.envelope.message_id, fixture.envelope.message_id);
    assert.equal(result.envelope.occurred_at, fixture.envelope.occurred_at);
    assert.equal(result.mapping_version, mapping.mapping_version);
  });
}

test('CR-012 specification cases cover every accepted and rejected channel', () => {
  const positiveChannels = new Set(suite.cases.filter((item) => item.id.startsWith('P')).map((item) => messageById.get(item.message).topic.split('/')[4]));
  const acceptedChannels = Object.entries(mapping.channel_map).filter(([, rule]) => rule.resolution === 'ACCEPT').map(([name]) => name);
  assert.deepEqual([...positiveChannels].sort(), acceptedChannels.sort());
  for (const [channel, rule] of Object.entries(mapping.channel_map)) {
    if (rule.resolution === 'REJECT') assert.ok(suite.cases.some((item) => item.topic?.split('/')[4] === channel && item.expected_error === rule.error));
  }
});

test('CR-012 reference mapping is deterministic and leaves the source message unchanged', () => {
  const { input } = hydrate(suite.cases[0]);
  const original = structuredClone(input);
  const first = mapLegacyTopicToBlueprint(input);
  const second = mapLegacyTopicToBlueprint(input);
  assert.deepEqual(first, second);
  assert.deepEqual(input, original);
  assert.notEqual(mapLegacyTopicToBlueprint({ ...input, mapping: { ...mapping, mapping_version: '0.1.0-draft.1' } }).mapping_digest, first.mapping_digest);
});
