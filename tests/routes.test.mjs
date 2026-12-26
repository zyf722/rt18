import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { APP_VERSION, FALLBACK_API_SOURCES, MANIFESTS } from '../src/api.ts';
import { normalizeConfig } from '../src/settings.ts';
import { Routes } from '../src/routes.ts';
import { installGM, manifest, reply, response, album, tick } from './fixture.mjs';

let requests, store, controller, routes;
const config = normalizeConfig();
const custom = normalizeConfig({
  sources: ['one.example.org', 'two.example.org', 'three.example.org'],
  auto: false,
});
const look = (preferences = config, id = '123') =>
  routes.lookup(id, preferences, controller.signal);
const host = (request) => new URL(request.url).hostname;
const albums = () => requests.filter((request) => request.url.includes('/album?'));
const mirrors = () => requests.filter((request) => MANIFESTS.includes(request.url));
const probes = () => requests.filter((request) => request.url.endsWith('/setting'));

beforeEach((t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  ({ requests, store } = installGM());
  controller = new AbortController();
  routes = new Routes();
});

async function refresh(hosts = ['fresh.example.org'], version = APP_VERSION) {
  const task = routes.refresh(2000, true);
  manifest(mirrors().at(-1), hosts);
  await tick();
  response(probes().at(-1), { jm3_version: version });
  assert.equal(await task, true);
}

test('a removed source stays out of the list and queries after refresh until re-added', async () => {
  const [removed, active] = FALLBACK_API_SOURCES;
  const preferences = normalizeConfig({ excluded: [removed] });
  await refresh([removed, active]);
  assert.ok(!routes.configuredSources(preferences).includes(removed));
  const task = look(preferences);
  assert.equal(host(albums()[0]), active);
  album(albums()[0]);
  await task;
  const restored = normalizeConfig({ ...preferences, sources: [removed] });
  assert.equal(routes.configuredSources(restored)[0], removed);
  assert.deepEqual(restored.excluded, []);
});

test('no traffic on page load, a slow manifest does not block a successful fallback', async () => {
  assert.equal(requests.length, 0);
  const task = look();
  assert.equal(mirrors().length, 1);
  assert.equal(albums().length, 1);
  album(albums()[0]);
  assert.equal((await task).id, 123);
  manifest(mirrors()[0], ['updated.example.com']);
  await tick();
  response(probes()[0], { jm3_version: '2.10.0' });
  await tick();
  assert.equal(routes.version, '2.10.0');
  assert.ok(routes.automaticSources().includes('updated.example.com'));
});

test('refresh is coalesced, invalid mirrors fail over and cannot erase good data', async () => {
  const task = routes.refresh(2000);
  assert.equal(routes.refresh(2000, true), task);
  reply(mirrors()[0], '<html>blocked</html>');
  await tick();
  manifest(mirrors()[1], ['127.0.0.1']);
  await tick();
  manifest(mirrors()[2], ['fresh.example.org']);
  await tick();
  probes()[0].onerror();
  assert.equal(await task, true);
  assert.equal(routes.automaticSources()[0], 'fresh.example.org');
  const failing = routes.refresh(1000, true);
  for (let i = 0; i < MANIFESTS.length; i++) {
    mirrors().at(-1).onerror();
    await tick();
  }
  assert.equal(await failing, false);
  assert.equal(new Routes().automaticSources()[0], 'fresh.example.org');
});

test('cache persists across reloads, retries after TTL and respects failure cooldown', async (t) => {
  await refresh();
  routes = new Routes();
  let task = look();
  assert.equal(host(albums()[0]), 'fresh.example.org');
  assert.equal(mirrors().length, 1);
  album(albums()[0]);
  await task;
  t.mock.timers.tick(6 * 3600_000);
  task = look();
  assert.equal(mirrors().length, 2);
  album(albums().at(-1));
  await task;
  for (let i = 0; i < MANIFESTS.length; i++) {
    mirrors().at(-1).onerror();
    await tick();
  }
  routes = new Routes();
  task = look();
  album(albums().at(-1));
  await task;
  assert.equal(mirrors().length, 1 + MANIFESTS.length);
  t.mock.timers.tick(60_000);
  task = look();
  assert.equal(mirrors().length, 2 + MANIFESTS.length);
  album(albums().at(-1));
  await task;
});

test('slow first host starts one backup, winner aborts loser and late callbacks are inert', async (t) => {
  const task = look(custom);
  t.mock.timers.tick(749);
  assert.equal(requests.length, 1);
  t.mock.timers.tick(1);
  assert.equal(requests.length, 2);
  t.mock.timers.tick(1500);
  assert.equal(requests.length, 2);
  album(requests[1]);
  assert.equal((await task).id, 123);
  assert.equal(requests[0].cancelled, true);
  requests[0].onerror();
  await tick();
  assert.equal(requests.length, 2);
  assert.deepEqual(custom.sources, ['one.example.org', 'two.example.org', 'three.example.org']);
});

test('bad hosts cool down then recover in user order, manual-only never contacts automatic hosts', async (t) => {
  const task = look(custom);
  response(requests[0], { id: 456, name: 'wrong' });
  await tick();
  album(requests[1]);
  await task;
  let next = look(custom);
  assert.equal(host(requests[2]), custom.sources[1]);
  album(requests[2]);
  await next;
  t.mock.timers.tick(60_000);
  next = look(custom);
  assert.equal(host(requests[3]), custom.sources[0]);
  album(requests[3]);
  await next;
  assert.equal(mirrors().length, 0);
  assert.equal(store.size, 0);
});

test('confirmed empty response stops without probing more hosts', async () => {
  const task = look(custom);
  reply(requests[0], { code: 200, data: [] });
  assert.equal(await task, null);
  assert.equal(requests.length, 1);
});

test('fresh but broken routes trigger one refresh, try a newly published host in same lookup', async (t) => {
  await refresh(['broken.example.org']);
  t.mock.timers.tick(61_000);
  const task = look();
  albums()[0].onerror();
  await tick();
  assert.equal(mirrors().length, 2);
  manifest(mirrors()[1], ['replacement.example.org']);
  await tick();
  response(probes()[1], { jm3_version: APP_VERSION });
  albums()[1].onerror();
  await tick();
  assert.equal(host(albums()[2]), 'replacement.example.org');
  album(albums()[2]);
  assert.equal((await task).id, 123);
  assert.equal(new Routes().automaticSources()[0], 'replacement.example.org');
});

test('all old-version requests can fail before settings return, then retry using new version', async () => {
  const task = look();
  manifest(mirrors()[0], FALLBACK_API_SOURCES);
  await tick();
  for (let i = 0; i < FALLBACK_API_SOURCES.length; i++) {
    albums()[i].onerror();
    await tick();
  }
  assert.equal(albums().length, FALLBACK_API_SOURCES.length);
  response(probes()[0], { jm3_version: '2.12.1' });
  await tick();
  assert.match(albums().at(-1).headers.tokenparam, /,2\.12\.1$/);
  album(albums().at(-1));
  assert.equal((await task).name, 'title 123');
  assert.equal(new Routes().version, '2.12.1');
});

test('untrusted custom version is not promoted to the automatic cache', async () => {
  const check = routes.check(custom.sources[0], 1000, controller.signal);
  response(probes()[0], { jm3_version: '9.99.99' });
  await check;
  assert.equal(routes.version, APP_VERSION);
});

test('dead hosts are never tried twice in a lookup and there is a wall clock deadline', async (t) => {
  const many = normalizeConfig({
    auto: false,
    timeout: 1000,
    sources: Array.from({ length: 32 }, (_, i) => `s${i}.example.com`),
  });
  const task = assert.rejects(look(many), { kind: 'timeout' });
  for (let i = 0; i < 8; i++) {
    t.mock.timers.tick(500);
    await tick();
  }
  await task;
  assert.equal(new Set(requests.map(host)).size, requests.length);
  assert.ok(requests.length <= 8);
  assert.ok(requests.every((req) => req.cancelled));
});

test('aborting a selection does not cancel shared discovery or another selection', async () => {
  const first = assert.rejects(look(), { kind: 'aborted' });
  const other = routes.lookup('456', config, new AbortController().signal);
  controller.abort();
  await first;
  assert.ok(albums()[0].cancelled);
  assert.equal(mirrors().length, 1);
  assert.ok(!mirrors()[0].cancelled);
  album(albums()[1]);
  assert.equal((await other).id, 456);
});

test('aborting after exhaustion settles promptly even with a pending mirror', async () => {
  const assertion = assert.rejects(look(), { kind: 'aborted' });
  for (let i = 0; i < FALLBACK_API_SOURCES.length; i++) {
    albums()[i].onerror();
    await tick();
  }
  controller.abort();
  await assertion;
  assert.equal(mirrors().length, 1);
});

test('reset cancels pending refresh and ignores late data', async () => {
  await refresh(['old.example.org']);
  const task = routes.refresh(5000, true);
  routes.reset();
  manifest(mirrors().at(-1), ['late.example.org']);
  assert.equal(await task, false);
  assert.equal(mirrors().at(-1).cancelled, true);
  assert.deepEqual(routes.automaticSources(), FALLBACK_API_SOURCES);
  assert.deepEqual(new Routes().automaticSources(), FALLBACK_API_SOURCES);
});

test('late result in a stale tab cannot roll back a newer version or list', async (t) => {
  await refresh(['first.example.org']);
  const oldTab = routes;
  const outstanding = look();
  routes = new Routes();
  t.mock.timers.tick(100);
  await refresh(['second.example.org'], '2.15.0');
  album(albums()[0]);
  await outstanding;
  const reopened = new Routes();
  assert.equal(reopened.version, '2.15.0');
  assert.ok(reopened.automaticSources().includes('second.example.org'));
  assert.equal(oldTab.version, '2.15.0');
  assert.equal(reopened.automaticSources()[0], 'first.example.org');
  t.mock.timers.tick(24 * 3600_000);
  assert.equal(reopened.automaticSources()[0], 'second.example.org');
  assert.ok(!reopened.automaticSources().includes('first.example.org'));
});

test('settings discovery uses an alternate when primary fails', async () => {
  const task = routes.refresh(5000);
  manifest(mirrors()[0], ['one.example.org', 'two.example.org']);
  await tick();
  probes()[0].onerror();
  await tick();
  assert.equal(host(probes()[1]), 'two.example.org');
  response(probes()[1], { jm3_version: '2.11.0' });
  assert.ok(await task);
  assert.equal(routes.version, '2.11.0');
});
