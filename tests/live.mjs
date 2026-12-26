// Explicit opt-in: no cookies, no browser profile, no artwork, no persistent data.
import assert from 'node:assert/strict';
import { APP_VERSION, MANIFESTS, fetchManifest, fetchVersion } from '../src/api.ts';
import { Routes } from '../src/routes.ts';
import { normalizeConfig } from '../src/settings.ts';

const storage = new Map();
globalThis.GM_getValue = (key, fallback) => storage.get(key) ?? fallback;
globalThis.GM_setValue = (key, value) => storage.set(key, value);
globalThis.GM_xmlhttpRequest = (request) => {
  const controller = new AbortController();
  fetch(request.url, {
    headers: request.headers,
    redirect: request.redirect,
    credentials: 'omit',
    signal: controller.signal,
  })
    .then(async (response) => {
      request.onload({
        status: response.status,
        finalUrl: response.url,
        responseText: await response.text(),
      });
    })
    .catch(() => (controller.signal.aborted ? request.onabort() : request.onerror()));
  return controller;
};

const options = { signal: new AbortController().signal, timeout: 8000 };
const sources = new Set();
for (const url of MANIFESTS) {
  try {
    const domains = await fetchManifest(url, options);
    domains.forEach((host) => sources.add(host));
    console.log(new URL(url).hostname, domains.length, 'routes');
  } catch (e) {
    console.warn(new URL(url).hostname, e.message);
  }
}
assert.ok(sources.size, 'No valid live manifest');
let healthy = 0;
for (const host of sources) {
  try {
    const version = await fetchVersion(host, APP_VERSION, options);
    console.log(host, 'version', version);
    healthy++;
  } catch (e) {
    console.warn(host, e.message);
  }
}
assert.ok(healthy, 'No working settings endpoint');
const routes = new Routes();
const config = normalizeConfig();
const id = '83981';
const album = await routes.lookup(id, config, options.signal);
assert.equal(String(album?.id), id);
assert.ok(album.name);
console.log(
  'Album ID and nonempty title verified, settings available on',
  healthy,
  '/',
  sources.size,
);
const miss = await routes.lookup('99999999', config, options.signal);
assert.equal(miss, null);
console.log('Missing ID classified correctly');
