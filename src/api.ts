// Crypto / JM Mobile API part is ported from https://github.com/hect0x7/JMComic-Crawler-Python

import CryptoJS from 'crypto-js';
import { GM_xmlhttpRequest } from '$';

const APP_TOKEN_SECRET = '18comicAPP';
const APP_DATA_SECRET = '185Hcomic3PAPP7R';
const APP_VERSION = '1.8.0';

const API_DOMAIN_SERVER_SECRET = 'diosfjckwpqpdfjkvnqQjsik';
const API_DOMAIN_SERVER_URLS = [
  'https://rup4a04-c01.tos-ap-southeast-1.bytepluses.com/newsvr-2025.txt',
  'https://rup4a04-c02.tos-cn-hongkong.bytepluses.com/newsvr-2025.txt',
  'https://rup4a04-c03.tos-cn-beijing.bytepluses.com.cn/newsvr-2025.txt',
  'https://jmappc01-1308024008.cos.ap-guangzhou.myqcloud.com/server-2024.txt',
];

export const FALLBACK_API_SOURCES = [
  'www.cdnaspa.club',
  'www.cdnaspa.vip',
  'www.cdnplaystation6.cc',
  'www.cdnplaystation6.vip',
];

const LEGACY_DEFAULT_API_SOURCE_SETS = [
  FALLBACK_API_SOURCES,
  ['www.cdnmhwscc.vip', 'www.cdnblackmyth.club', 'www.cdnmhws.cc', 'www.cdnuc.vip'],
  [
    'www.cdnmhwscc.vip',
    'www.cdnplaystation6.club',
    'www.cdnplaystation6.org',
    'www.cdnuc.vip',
    'www.cdn-mspjmapiproxy.xyz',
  ],
];

interface JMEncodedResponse {
  code: number;
  data: string;
}

interface GMResponseLike {
  status?: number;
  responseText: string;
}

interface FetchAlbumOptions {
  timeout?: number;
}

export interface JMAlbum {
  id: number;
  name: string;

  /** Unix timestamp */
  addtime: string;

  total_views: string;
  likes: string;
  comment_total: string;

  author: string[];
  tags: string[];
  works: string[];
  actors: string[];
}

const getTokenWithTokenparam = (
  ts: number,
  ver: string = APP_VERSION,
  secret: string = APP_TOKEN_SECRET,
) => {
  const tokenparam = `${ts},${ver}`;
  const token = CryptoJS.MD5(`${ts}${secret}`).toString();
  return {
    token,
    tokenparam,
  };
};

const decodeDataText = (
  data: string,
  ts: string | number,
  secret: string = APP_DATA_SECRET,
): string => {
  const dataWordArray = CryptoJS.enc.Base64.parse(data);
  const token = CryptoJS.MD5(`${ts}${secret}`).toString();
  const tokenWordArray = CryptoJS.enc.Utf8.parse(token);
  const encrypted = CryptoJS.lib.CipherParams.create({
    ciphertext: dataWordArray,
  });
  const decrypted = CryptoJS.AES.decrypt(encrypted, tokenWordArray, {
    mode: CryptoJS.mode.ECB,
    padding: CryptoJS.pad.Pkcs7,
  });
  return decrypted.toString(CryptoJS.enc.Utf8);
};

const decodeJsonData = <T>(data: string, ts: string | number, secret?: string): T => {
  return JSON.parse(decodeDataText(data, ts, secret)) as T;
};

const requestText = (url: string, timeout: number, headers?: Record<string, string>) => {
  return new Promise<string>((resolve, reject) => {
    GM_xmlhttpRequest({
      method: 'GET',
      url,
      timeout,
      headers,
      onload: (gmResponse: GMResponseLike) => {
        if (gmResponse.status && gmResponse.status >= 400) {
          reject(new Error(`HTTP ${gmResponse.status}`));
          return;
        }
        resolve(gmResponse.responseText);
      },
      onerror: () => reject(new Error('request failed')),
      ontimeout: () => reject(new Error('request timeout')),
    });
  });
};

const stripNonAsciiPrefix = (text: string) => {
  let result = text;
  while (result && result.charCodeAt(0) > 127) {
    result = result.slice(1);
  }
  return result;
};

export const normalizeApiSource = (source: string) => {
  const trimmed = source.trim();
  if (!trimmed) return '';

  try {
    return new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).host;
  } catch {
    return trimmed.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  }
};

export const normalizeApiSources = (sources: string[]) => {
  return Array.from(new Set(sources.map(normalizeApiSource).filter(Boolean)));
};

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
  for (const url of API_DOMAIN_SERVER_URLS) {
    try {
      const encryptedText = stripNonAsciiPrefix(await requestText(url, timeout));
      const decodedText = decodeDataText(encryptedText, '', API_DOMAIN_SERVER_SECRET);
      const data = JSON.parse(decodedText) as { Server?: string[] };
      const sources = normalizeApiSources(data.Server ?? []);
      if (sources.length > 0) {
        return sources;
      }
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
  options: FetchAlbumOptions = {},
) => {
  const timestamp = Math.floor(Date.now() / 1000);
  GM_xmlhttpRequest({
    method: 'GET',
    url: `https://${normalizeApiSource(jmSite)}/album?id=${jmId}`,
    timeout: options.timeout ?? 5000,
    headers: {
      ...getTokenWithTokenparam(timestamp),
      'Accept-Encoding': 'gzip, deflate',
      'User-Agent': navigator.userAgent,
    },
    onload: (gmResponse: GMResponseLike) => {
      try {
        const resp: JMEncodedResponse = JSON.parse(gmResponse.responseText);
        const album = decodeJsonData<JMAlbum>(resp.data, timestamp);
        callback(album);
      } catch {
        callback(null);
      }
    },
    onerror: () => callback(null),
    ontimeout: () => callback(null),
  });
};
