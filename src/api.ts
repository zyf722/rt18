// JM mobile protocol adapted from hect0x7/JMComic-Crawler-Python.
// Bundle the required CryptoJS modules so that a CDN outage cannot prevent startup.
import CryptoJS from 'crypto-js/core.js';
import AES from 'crypto-js/aes.js';
import MD5 from 'crypto-js/md5.js';
import ECB from 'crypto-js/mode-ecb.js';

const APP_SECRET = '185Hcomic3PAPP7R';
const DOMAIN_SECRET = 'diosfjckwpqpdfjkvnqQjsik';
export const APP_VERSION = '2.1.15';

export const MANIFESTS = [
  'https://rup4a04-c03.tos-cn-beijing.bytepluses.com.cn/newsvr-2025.txt',
  'https://rup4a04-c02.tos-cn-hongkong.bytepluses.com/newsvr-2025.txt',
  'https://rup4a04-c01.tos-ap-southeast-1.bytepluses.com/newsvr-2025.txt',
];

export const FALLBACK_API_SOURCES = [
  'www.cdnbtd.net',
  'www.cdnutc.cc',
  'www.cdngwc.net',
  'www.cdngwc.club',
  'www.cdnbtd.me',
];

export interface JMAlbum {
  id: number;
  name: string;
  addtime: string;
  total_views: string;
  likes: string;
  comment_total: string;
  author: string[];
  tags: string[];
  works: string[];
  actors: string[];
}

export function normalizeApiSource(source: unknown): string {
  if (typeof source !== 'string') return '';
  const input = source.trim();
  if (!input || /[\s\\@?#]/.test(input)) return '';
  try {
    const url = new URL(input.includes('://') ? input : `https://${input}`);
    // @connect * is needed for rotating hosts. Only accept DNS names, never URL
    // credentials, IP literals, local hostnames, or non-HTTP protocols.
    if (
      !/^https?:$/.test(url.protocol) ||
      url.hostname.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) ||
      /\.(?:localhost|local|internal|lan|home|arpa)$/.test(url.hostname)
    )
      return '';
    return url.host;
  } catch {
    return '';
  }
}

export function normalizeApiSources(sources: unknown): string[] {
  if (!Array.isArray(sources)) return [];
  return [...new Set(sources.map(normalizeApiSource).filter(Boolean))];
}

export function validVersion(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,4}(?:\.\d{1,4}){2}$/.test(value);
}

export function newerVersion(current: string, candidate: unknown): string {
  if (!validVersion(candidate)) return current;
  const parts = current.split('.');
  for (const [i, part] of candidate.split('.').entries()) {
    const diff = Number(part) - Number(parts[i]);
    if (diff) return diff > 0 ? candidate : current;
  }
  return current;
}

export class RequestError extends Error {
  kind: 'network' | 'timeout' | 'aborted' | 'response' | 'http';
  constructor(kind: RequestError['kind'], message: string = kind) {
    super(message);
    this.kind = kind;
  }
}

interface RequestOptions {
  timeout: number;
  signal: AbortSignal;
}

function requestText(
  url: string,
  { timeout, signal }: RequestOptions,
  headers?: Record<string, string>,
) {
  return new Promise<string>((resolve, reject) => {
    if (signal.aborted) return reject(new RequestError('aborted'));
    let handle: { abort(): void } | undefined;
    let settled = false;
    function finish(result: string | Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (typeof result === 'string') resolve(result);
      else reject(result);
    }
    function stop(kind: 'aborted' | 'timeout') {
      if (settled) return;
      finish(new RequestError(kind));
      // Managers differ in whether abort is supported and whether it fires onabort.
      try {
        handle?.abort();
      } catch {
        /* already settled */
      }
    }
    const abort = () => stop('aborted');
    // Some managers ignore their own timeout when using anonymous/fetch mode.
    const timer = setTimeout(() => stop('timeout'), timeout);
    signal.addEventListener('abort', abort, { once: true });
    try {
      handle = GM_xmlhttpRequest({
        method: 'GET',
        url,
        timeout,
        headers,
        anonymous: true,
        nocache: true,
        redirect: 'error',
        onload: ({ status, responseText, finalUrl }) => {
          if (!(status >= 200 && status < 300)) {
            finish(new RequestError('http', `HTTP ${status}`));
          } else if (
            (finalUrl && !finalUrl.startsWith(new URL(url).origin + '/')) ||
            typeof responseText !== 'string' ||
            responseText.length > 2_000_000
          ) {
            finish(new RequestError('response'));
          } else {
            finish(responseText.trim());
          }
        },
        onabort: () => finish(new RequestError('aborted')),
        onerror: () => finish(new RequestError('network')),
        ontimeout: () => finish(new RequestError('timeout')),
      });
    } catch {
      finish(new RequestError('network'));
    }
  });
}

function decode(data: string, key: string) {
  const ciphertext = CryptoJS.enc.Base64.parse(data.trim());
  const params = CryptoJS.lib.CipherParams.create({ ciphertext });
  const bytes = AES.decrypt(params, CryptoJS.enc.Utf8.parse(MD5(key).toString()), { mode: ECB });
  return JSON.parse(bytes.toString(CryptoJS.enc.Utf8).trim());
}

export async function fetchManifest(url: string, options: RequestOptions): Promise<string[]> {
  const text = await requestText(url, options);
  try {
    const data = decode(text.replace(/^[^\x00-\x7f]+/, ''), DOMAIN_SECRET);
    const extra = Array.isArray(data.jm3_Server)
      ? data.jm3_Server.map((entry: unknown) => (Array.isArray(entry) ? entry[0] : entry))
      : [];
    const servers = Array.isArray(data.Server) ? data.Server : [];
    const sources = normalizeApiSources([...servers, ...extra])
      .filter((source) => !source.includes(':'))
      .slice(0, 16);
    if (sources.length) return sources;
  } catch {
    /* invalid or outdated mirror */
  }
  throw new RequestError('response');
}

async function apiRequest(source: string, path: string, version: string, options: RequestOptions) {
  const host = normalizeApiSource(source);
  if (!host || !validVersion(version)) throw new RequestError('response');
  const ts = Math.floor(Date.now() / 1000);
  const text = await requestText(`https://${host}${path}`, options, {
    token: MD5(`${ts}${APP_SECRET}`).toString(),
    tokenparam: `${ts},${version}`,
  });
  try {
    const response = JSON.parse(text);
    if (response.code === 200) {
      return typeof response.data === 'string'
        ? decode(response.data, `${ts}${APP_SECRET}`)
        : response.data;
    }
  } catch {
    /* HTML, invalid JSON or unexpected encoding */
  }
  throw new RequestError('response');
}

export async function fetchVersion(source: string, version: string, options: RequestOptions) {
  const data = await apiRequest(source, '/setting', version, options);
  if (!validVersion(data?.jm3_version)) throw new RequestError('response');
  return data.jm3_version as string;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.trim()) : [];
const statistic = (value: unknown) =>
  typeof value === 'number' || typeof value === 'string' ? String(value) : '';

// A successful empty result is distinct from a failed route.
export async function fetchAlbum(
  source: string,
  id: string,
  version: string,
  options: RequestOptions,
): Promise<JMAlbum | null> {
  if (!/^[1-9]\d{0,8}$/.test(id)) throw new RequestError('response');
  const data = await apiRequest(source, `/album?id=${id}`, version, options);
  if (Array.isArray(data) && data.length === 0) return null;
  if (
    (data?.id !== id && data?.id !== Number(id)) ||
    typeof data.name !== 'string' ||
    !data.name.trim()
  ) {
    throw new RequestError('response');
  }
  return {
    id: Number(id),
    name: data.name.trim(),
    addtime: statistic(data.addtime),
    total_views: statistic(data.total_views),
    likes: statistic(data.likes),
    comment_total: statistic(data.comment_total),
    author: strings(data.author),
    tags: strings(data.tags),
    works: strings(data.works),
    actors: strings(data.actors),
  };
}

const LEGACY_DEFAULT_API_SOURCE_SETS = [
  FALLBACK_API_SOURCES,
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

export const isDefaultApiSources = (sources: string[]) => {
  const normalized = normalizeApiSources(sources).sort();
  return LEGACY_DEFAULT_API_SOURCE_SETS.some((defaults) => {
    const normalizedDefaults = normalizeApiSources(defaults).sort();
    return (
      normalized.length === normalizedDefaults.length &&
      normalized.every((source, index) => source === normalizedDefaults[index])
    );
  });
};

export const fetchLatestApiSources = async (timeout: number = 10000) => {
  for (const url of MANIFESTS) {
    try {
      return await fetchManifest(url, { timeout, signal: new AbortController().signal });
    } catch {
      // Try the next domain server.
    }
  }

  return null;
};

export const JMFetchAlbumInfo = (
  jmSite: string,
  jmId: string | number,
  callback: (album: JMAlbum | null) => void,
  options: { timeout?: number } = {},
) => {
  const { signal } = new AbortController();
  void fetchAlbum(jmSite, String(jmId), APP_VERSION, { timeout: options.timeout ?? 5000, signal })
    .then(callback, () => callback(null));
};
