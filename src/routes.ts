import {
  APP_VERSION,
  FALLBACK_API_SOURCES,
  MANIFESTS,
  RequestError,
  fetchAlbum,
  fetchManifest,
  fetchVersion,
  newerVersion,
  normalizeApiSources,
  type JMAlbum,
} from './api.ts';
import { readStored, writeStored, type Config } from './settings.ts';

const CACHE_KEY = 'rt18_routes_v2';
const REFRESH_INTERVAL = 6 * 60 * 60_000;
const RETRY_INTERVAL = 60_000;
const PREFERRED_TTL = 24 * 60 * 60_000;

interface RouteCache {
  sources: string[];
  updatedAt: number;
  attemptedAt: number;
  version: string;
  lastGood: string;
  goodAt: number;
}

function normalizeCache(saved?: RouteCache): RouteCache {
  const sources = normalizeApiSources(saved?.sources).slice(0, 16);
  const past = (time?: number) => (time && Number.isFinite(time) && time <= Date.now() ? time : 0);
  return {
    sources,
    updatedAt: sources.length ? past(saved?.updatedAt) : 0,
    attemptedAt: past(saved?.attemptedAt),
    version: newerVersion(APP_VERSION, saved?.version),
    lastGood: normalizeApiSources([saved?.lastGood])[0] ?? '',
    goodAt: past(saved?.goodAt),
  };
}

// Give the preferred host a head start. At most two requests run at once,
// including when one host never responds. A confirmed miss is also a result.
function firstResult<T>(
  next: () => string | undefined,
  attempt: (source: string, signal: AbortSignal) => Promise<T>,
  parent: AbortSignal,
  delay: number,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const group = new AbortController();
    let active = 0;
    let timer: ReturnType<typeof setTimeout>;
    let lastError: unknown = new RequestError('network');

    function close() {
      clearTimeout(timer);
      parent.removeEventListener('abort', cancel);
      group.abort();
    }
    function cancel() {
      close();
      reject(new RequestError('aborted'));
    }
    function start() {
      if (group.signal.aborted) return;
      const source = next();
      if (!source) {
        if (!active) {
          close();
          reject(lastError);
        }
        return;
      }
      active++;
      attempt(source, group.signal).then(
        (result) => {
          if (group.signal.aborted) return;
          close();
          resolve(result);
        },
        (error) => {
          active--;
          lastError = error;
          start();
        },
      );
    }
    if (parent.aborted) return cancel();
    parent.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(start, delay);
    start();
  });
}

export class Routes {
  private cache = normalizeCache(readStored(CACHE_KEY));
  private pending?: Promise<boolean>;
  private controller = new AbortController();
  private readonly cooldown = new Map<string, number>();

  get updatedAt() {
    return this.cache.updatedAt;
  }
  get version() {
    return this.cache.version;
  }

  // A long-lived tab can finish a lookup after another tab refreshed the
  // manifest. Keep independently newer fields when saving a successful host.
  private syncCache() {
    const stored = normalizeCache(readStored(CACHE_KEY));
    if (stored.updatedAt > this.updatedAt) {
      this.cache.sources = stored.sources;
      this.cache.updatedAt = stored.updatedAt;
    }
    if (stored.goodAt > this.cache.goodAt) {
      this.cache.lastGood = stored.lastGood;
      this.cache.goodAt = stored.goodAt;
    }
    this.cache.attemptedAt = Math.max(this.cache.attemptedAt, stored.attemptedAt);
    this.cache.version = newerVersion(this.version, stored.version);
  }

  private persist() {
    this.syncCache();
    writeStored(CACHE_KEY, this.cache);
  }

  automaticSources() {
    const preferred = Date.now() - this.cache.goodAt < PREFERRED_TTL ? this.cache.lastGood : '';
    return [
      ...new Set([preferred, ...this.cache.sources, ...FALLBACK_API_SOURCES].filter(Boolean)),
    ];
  }

  configuredSources(config: Config) {
    const sources = new Set(config.sources);
    if (config.auto) {
      for (const host of this.automaticSources()) {
        if (!config.excluded.includes(host)) sources.add(host);
      }
    }
    return [...sources];
  }

  private candidates(config: Config) {
    // Always allow recovery, even after a network switch left every host cooling down.
    const now = Date.now();
    const cooling = (host: string) => Number((this.cooldown.get(host) ?? 0) > now);
    return this.configuredSources(config).sort((a, b) => cooling(a) - cooling(b));
  }

  refresh(timeout: number, manual = false): Promise<boolean> {
    if (this.pending) return this.pending;
    if (!manual && this.cache.attemptedAt && Date.now() - this.cache.attemptedAt < RETRY_INTERVAL)
      return Promise.resolve(false);

    const { signal } = this.controller;
    const mirrors = [...MANIFESTS];
    const limit = Math.min(timeout, 4000);
    this.cache.attemptedAt = Date.now();
    this.pending = firstResult(
      () => mirrors.shift(),
      (url, signal) => fetchManifest(url, { signal, timeout: limit }),
      signal,
      350,
    )
      .then(
        async (sources) => {
          if (signal.aborted) return false;
          this.cache.sources = sources;
          this.cache.updatedAt = Date.now();
          // Publish the new hosts immediately. Version discovery is optional,
          // but must work even when an old version fails every album request.
          this.persist();
          const preferred = this.automaticSources()
            .filter((host) => sources.includes(host))
            .slice(0, 2);
          try {
            await firstResult(
              () => preferred.shift(),
              (host, signal) => this.check(host, limit, signal),
              signal,
              750,
            );
          } catch {
            /* keep the last working version */
          }
          return !signal.aborted;
        },
        () => false,
      )
      .finally(() => {
        if (!signal.aborted) {
          this.persist();
          this.pending = undefined;
        }
      });
    return this.pending;
  }

  // A custom endpoint must never change the version used by other routes.
  async check(source: string, timeout: number, signal: AbortSignal) {
    const version = await fetchVersion(source, this.version, { timeout, signal });
    if (!signal.aborted && this.automaticSources().includes(source)) {
      const next = newerVersion(this.version, version);
      if (next !== this.version) {
        this.cache.version = next;
        this.persist();
      }
    }
    return version;
  }

  async lookup(
    id: string,
    config: Config,
    signal: AbortSignal,
    onAttempt?: (count: number) => void,
  ): Promise<JMAlbum | null> {
    if (signal.aborted) throw new RequestError('aborted');
    const { timeout, auto } = config;
    if (auto) this.syncCache();
    const deadline = new AbortController();
    const abort = () => deadline.abort();
    const timer = setTimeout(abort, Math.min(timeout * 3 + 1000, 30000));
    signal.addEventListener('abort', abort, { once: true });
    const attempted = new Map<string, string>();
    let attempts = 0;
    const next = () => this.candidates(config).find((host) => attempted.get(host) !== this.version);

    const run = () =>
      firstResult(
        next,
        async (host, signal) => {
          attempted.set(host, this.version);
          onAttempt?.(++attempts);
          try {
            const result = await fetchAlbum(host, id, this.version, { timeout, signal });
            if (!signal.aborted) {
              this.cooldown.delete(host);
              if (
                auto &&
                this.automaticSources().includes(host) &&
                (host !== this.cache.lastGood || Date.now() - this.cache.goodAt > REFRESH_INTERVAL)
              ) {
                this.cache.lastGood = host;
                this.cache.goodAt = Date.now();
                this.persist();
              }
            }
            return result;
          } catch (error) {
            if (!signal.aborted) {
              this.cooldown.set(host, Date.now() + RETRY_INTERVAL);
              // Start recovery while the next route is in flight.
              if (auto && this.automaticSources().includes(host)) refresh ??= this.refresh(timeout);
            }
            throw error;
          }
        },
        deadline.signal,
        Math.min(timeout / 2, 750),
      );

    // Discovery is shared by concurrent lookups. Don't block a working route
    // on a stale cache or an unavailable manifest.
    let refresh =
      auto && (!this.updatedAt || Date.now() - this.updatedAt >= REFRESH_INTERVAL)
        ? this.refresh(timeout)
        : undefined;
    try {
      try {
        return await run();
      } catch (error) {
        if (!auto || deadline.signal.aborted) throw error;
        // Wait for any new hosts or updated version, without tying the
        // lifetime of the shared refresh to one selection.
        refresh ??= this.refresh(timeout);
        const cancelled = new Promise<false>((resolve) => {
          deadline.signal.addEventListener('abort', () => resolve(false), { once: true });
        });
        if ((await Promise.race([refresh, cancelled])) && next()) {
          return await run();
        }
        throw error;
      }
    } catch (error) {
      if (deadline.signal.aborted) throw new RequestError(signal.aborted ? 'aborted' : 'timeout');
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }

  reset() {
    this.controller.abort();
    this.controller = new AbortController();
    this.pending = undefined;
    this.cooldown.clear();
    writeStored(CACHE_KEY, null);
    this.cache = normalizeCache();
  }
}
