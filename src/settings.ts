import { FALLBACK_API_SOURCES, normalizeApiSources } from './api.ts';

export interface Config {
  sources: string[];
  excluded: string[];
  auto: boolean;
  timeout: number;
  jmWebsiteUrl: string;
  layout: 'compact' | 'details';
}

const DEFAULT_WEBSITE = 'https://18comic.vip';
const LEGACY_DEFAULTS = [
  FALLBACK_API_SOURCES,
  FALLBACK_API_SOURCES.slice(0, 4),
  ['www.cdnaspa.club', 'www.cdnaspa.vip', 'www.cdnplaystation6.cc', 'www.cdnplaystation6.vip'],
  ['www.cdnmhwscc.vip', 'www.cdnblackmyth.club', 'www.cdnmhws.cc', 'www.cdnuc.vip'],
  [
    'www.cdnmhwscc.vip',
    'www.cdnplaystation6.club',
    'www.cdnplaystation6.org',
    'www.cdnuc.vip',
    'www.cdn-mspjmapiproxy.xyz',
  ],
];

export function normalizeWebsite(value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
      return '';
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function validTimeout(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1000 && value <= 30000;
}

export function normalizeConfig(candidate?: Partial<Config> | null): Config {
  let sources = normalizeApiSources(candidate?.sources);
  // v1.1 wrote the fetched list into the user's preferences. Keep unknown
  // lists as priorities, but let them recover through discovery when stale.
  if (
    candidate?.auto === undefined &&
    LEGACY_DEFAULTS.some(
      (defaults) =>
        sources.length === defaults.length && defaults.every((host, i) => sources[i] === host),
    )
  )
    sources = [];
  return {
    sources,
    excluded: normalizeApiSources(candidate?.excluded).filter((host) => !sources.includes(host)),
    auto: candidate?.auto !== false || !sources.length,
    timeout: validTimeout(candidate?.timeout) ? candidate.timeout : 5000,
    jmWebsiteUrl: normalizeWebsite(candidate?.jmWebsiteUrl) || DEFAULT_WEBSITE,
    layout: candidate?.layout === 'compact' ? 'compact' : 'details',
  };
}

export function readStored<T>(key: string): T | undefined {
  try {
    return JSON.parse(GM_getValue(key, 'null')) ?? undefined;
  } catch {
    return undefined;
  }
}

export function writeStored(key: string, value: unknown): boolean {
  try {
    GM_setValue(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function configKey() {
  return `rt18_config:${location.origin}`;
}

export function loadConfig(): Config {
  const saved = readStored<Config>(configKey());
  if (saved) return normalizeConfig(saved);
  try {
    const old = localStorage.getItem('rt18_config');
    if (old) {
      const migrated = normalizeConfig(JSON.parse(old));
      saveConfig(migrated);
      return migrated;
    }
  } catch {
    /* localStorage may be disabled or corrupt */
  }
  return normalizeConfig();
}

export function saveConfig(config: Config) {
  return writeStored(configKey(), config);
}
