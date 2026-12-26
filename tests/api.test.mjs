import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  APP_VERSION,
  MANIFESTS,
  fetchManifest,
  fetchAlbum,
  fetchVersion,
  newerVersion,
  normalizeApiSources,
} from '../src/api.ts';
import { extractId } from '../src/selection.ts';
import { normalizeConfig, normalizeWebsite, loadConfig, saveConfig } from '../src/settings.ts';
import { installGM, manifest, reply, response } from './fixture.mjs';

let requests, controller, options;
beforeEach(() => {
  ({ requests } = installGM());
  controller = new AbortController();
  options = { timeout: 500, signal: controller.signal };
});
const fetchOne = () => fetchAlbum('example.com', '123', APP_VERSION, options);

test('selection strips separators and leading zeroes without rounding long numbers', () => {
  assert.equal(extractId('JM ００1-2·３号'), '123');
  for (const text of ['no digits', '000', '18312341234', '9'.repeat(512), 'x'.repeat(1025) + '123'])
    assert.equal(extractId(text), null);
});

test('normalize public DNS hosts, deduplicate and reject unsafe or malformed URLs', () => {
  assert.deepEqual(
    normalizeApiSources([
      ' Http://EXAMPLE.com/path ',
      'example.com',
      'ftp://invalid.com',
      'test.example.com:8443',
      'localhost',
      'localhost.local',
      'https://user:pass@foo.com',
      'http://[::1]',
      '127.0.0.1',
      '2130706433',
      'javascript:alert(1)',
      'https://a..com',
      'not valid',
      null,
      5,
      {},
      '-bad.com',
    ]),
    ['example.com', 'test.example.com:8443'],
  );
  assert.equal(normalizeWebsite('https://EXAMPLE.com/base///'), 'https://example.com/base');
  for (const url of [
    'javascript:alert(1)',
    'file:///test',
    'https://name:pass@test.com',
    'https://a.org?q=1',
  ])
    assert.equal(normalizeWebsite(url), '');
});

test('legacy defaults migrate to automatic mode, custom priorities survive', () => {
  const config = normalizeConfig({
    sources: [
      'www.cdnaspa.club',
      'www.cdnaspa.vip',
      'www.cdnplaystation6.cc',
      'www.cdnplaystation6.vip',
    ],
  });
  assert.deepEqual(config.sources, []);
  assert.equal(config.auto, true);
  assert.deepEqual(normalizeConfig({ sources: ['api.example.com'] }).sources, ['api.example.com']);
  assert.equal(normalizeConfig({ sources: [], auto: false }).auto, true);
  assert.equal(normalizeConfig({ sources: ['api.example.com'], auto: false }).auto, false);
  for (const timeout of [0, -1, 1e10, NaN, Infinity, '9999', 1000.2])
    assert.equal(normalizeConfig({ timeout }).timeout, 5000);
});

test('storage failures and corrupt legacy JSON do not prevent startup', () => {
  globalThis.location = { origin: 'https://sample.invalid' };
  globalThis.localStorage = {
    getItem() {
      throw Error('blocked');
    },
  };
  globalThis.GM_getValue = globalThis.GM_setValue = () => {
    throw Error('blocked');
  };
  assert.deepEqual(loadConfig(), normalizeConfig());
  assert.equal(saveConfig(normalizeConfig()), false);
  globalThis.localStorage = { getItem: () => '{broken' };
  assert.deepEqual(loadConfig(), normalizeConfig());
});

test('settings migrated once per origin', () => {
  globalThis.location = { origin: 'https://sample.invalid' };
  globalThis.localStorage = { getItem: () => '{"layout":"compact","timeout":3000}' };
  assert.equal(loadConfig().layout, 'compact');
  globalThis.localStorage.getItem = () => null;
  assert.equal(loadConfig().timeout, 3000);
  globalThis.location.origin = 'https://other.invalid';
  assert.equal(loadConfig().timeout, 5000);
});

test('version comparison is numeric, rejects malformed or downgraded versions', () => {
  assert.equal(newerVersion('2.9.10', '2.10.0'), '2.10.0');
  for (const value of [null, '1.9.9', '2.1.3', '2.1.20\r\nOther: foo', '99', '1.2.x'])
    assert.equal(newerVersion('2.1.15', value), '2.1.15');
});

test('manifest accepts a BOM, legacy Server and extra jm3_Server rows', async () => {
  const task = fetchManifest(MANIFESTS[0], options);
  manifest(
    requests[0],
    ['one.example.org', '127.0.0.1', null],
    [['two.example.org', '线路'], ['one.example.org'], []],
  );
  assert.deepEqual(await task, ['one.example.org', 'two.example.org']);
  const empty = fetchManifest(MANIFESTS[0], options);
  manifest(requests[1], ['localhost']);
  await assert.rejects(empty, { kind: 'response' });
});

test('mobile request interoperates with independent encoded fixture and sanitizes fields', async () => {
  const task = fetchOne();
  const request = requests[0];
  assert.equal(request.url, 'https://example.com/album?id=123');
  assert.equal(request.anonymous, true);
  assert.equal(request.redirect, 'error');
  const [ts, version] = request.headers.tokenparam.split(',');
  assert.equal(version, APP_VERSION);
  assert.equal(
    request.headers.token,
    createHash('md5')
      .update(ts + '185Hcomic3PAPP7R')
      .digest('hex'),
  );
  response(request, { id: '123', name: ' 测试 ', tags: [4, '有效'], likes: 5, author: null });
  assert.deepEqual(await task, {
    id: 123,
    name: '测试',
    tags: ['有效'],
    likes: '5',
    author: [],
    addtime: '',
    works: [],
    actors: [],
    comment_total: '',
    total_views: '',
  });
});

test('empty data is a confirmed miss, invalid or wrong albums and HTML are failures', async () => {
  const missing = fetchOne();
  reply(requests.at(-1), { code: 200, data: [] });
  assert.equal(await missing, null);
  for (const payload of [
    { id: 123 },
    { id: 456, name: 'wrong' },
    { id: 123, name: ' ' },
    { id: [123], name: 'bad' },
    { id: 0 },
    null,
  ]) {
    const task = fetchOne();
    response(requests.at(-1), payload);
    await assert.rejects(task, { kind: 'response' });
  }
  for (const payload of ['<html>', { code: 200, data: 'invalid' }, { code: 401, data: [] }]) {
    const task = fetchOne();
    reply(requests.at(-1), payload);
    await assert.rejects(task, { kind: 'response' });
  }
  for (const status of [0, 301, 404, 500]) {
    const task = fetchOne();
    reply(requests.at(-1), { code: 200, data: [] }, status);
    await assert.rejects(task, { kind: 'http' });
  }
});

test('version probe validates decoded setting', async () => {
  const task = fetchVersion('example.org', APP_VERSION, options);
  response(requests[0], { jm3_version: '2.11.1' });
  assert.equal(await task, '2.11.1');
  const bad = fetchVersion('example.org', APP_VERSION, options);
  response(requests[1], { jm3_version: '12.23.invalid' });
  await assert.rejects(bad, { kind: 'response' });
});

test('timeouts and cancellation settle even if the manager ignores callbacks', async () => {
  options.timeout = 15;
  await assert.rejects(fetchOne(), { kind: 'timeout' });
  assert.equal(requests[0].cancelled, true);
  const task = fetchOne();
  controller.abort();
  await assert.rejects(task, { kind: 'aborted' });
  assert.equal(requests[1].cancelled, true);
  await assert.rejects(fetchOne(), { kind: 'aborted' });
  assert.equal(requests.length, 2);
  globalThis.GM_xmlhttpRequest = () => {
    throw Error('denied');
  };
  await assert.rejects(
    fetchVersion('example.org', APP_VERSION, {
      signal: new AbortController().signal,
      timeout: 200,
    }),
    { kind: 'network' },
  );
});
