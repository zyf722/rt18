import { createCipheriv, createHash } from 'node:crypto';

export function installGM() {
  const store = new Map();
  globalThis.GM_getValue = (key, fallback) => store.get(key) ?? fallback;
  globalThis.GM_setValue = (key, value) => store.set(key, value);
  const requests = [];
  globalThis.GM_xmlhttpRequest = (request) => {
    requests.push(request);
    return {
      abort() {
        request.cancelled = true;
        request.onabort();
      },
    };
  };
  return { store, requests };
}

export const tick = () => new Promise((resolve) => setImmediate(resolve));

function encoded(payload, secret) {
  const key = createHash('md5').update(secret).digest('hex');
  const cipher = createCipheriv('aes-256-ecb', key, null);
  return Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]).toString('base64');
}

export function reply(request, payload, status = 200) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  request.onload({ status, responseText: '\ufeff' + text + '\n', finalUrl: request.url });
}

export function manifest(request, hosts, extra = []) {
  reply(request, encoded({ Server: hosts, jm3_Server: extra }, 'diosfjckwpqpdfjkvnqQjsik'));
}

export function response(request, payload) {
  const timestamp = request.headers.tokenparam.split(',')[0];
  reply(request, { code: 200, data: encoded(payload, timestamp + '185Hcomic3PAPP7R') });
}

export function album(request) {
  const id = Number(new URL(request.url).searchParams.get('id'));
  response(request, { id, name: 'title ' + id });
}
