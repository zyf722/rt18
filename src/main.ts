import styles from './style.css?inline';
import configStyles from './config-style.css?inline';
import uiHtml from './ui.html?raw';
import loadingIcon from './icons/loading.svg';
import failIcon from './icons/fail.svg';
import successIcon from './icons/success.svg';
import warningIcon from './icons/warning.svg';
import doneIcon from './icons/done.svg';
import copyIcon from './icons/copy.svg';
import viewIcon from './icons/view.svg';
import likeIcon from './icons/like.svg';
import commentIcon from './icons/comment.svg';
import { GM_registerMenuCommand, GM_setClipboard } from '$';
import { RequestError, type JMAlbum } from './api.ts';
import { openConfigDialog } from './config.ts';
import { loadConfig, normalizeConfig, saveConfig } from './settings.ts';
import { Routes } from './routes.ts';
import { placePopup, selectedId, watchTranslations, type SelectionAnchor } from './selection.ts';

const config = loadConfig();
const routes = new Routes();
const host = document.createElement('div');
const root = host.attachShadow({ mode: 'closed' });
const style = document.createElement('style');
style.textContent = styles + configStyles;
root.innerHTML = uiHtml;
root.append(style);
document.documentElement.append(host);

const popup = root.getElementById('jm-popup')!;
const number = root.getElementById('jm-number')!;
const icon = root.getElementById('jm-number-icon')!;
const title = root.getElementById('jm-title-text') as HTMLAnchorElement;
const details = root.getElementById('jm-details-container')!;
const copy = root.getElementById('jm-copy') as HTMLButtonElement;
const copyImage = root.getElementById('jm-copy-icon')!;
const retry = root.getElementById('jm-retry')!;

const cache = new Map<string, { album: JMAlbum; expires: number }>();
let current:
  | {
      id: string;
      anchor: SelectionAnchor;
      controller: AbortController;
      translationRect: ReturnType<typeof watchTranslations>;
    }
  | undefined;
let closeConfig: (() => void) | undefined;
let copyTimer: number;
let selectionTimer: number;

function hide() {
  clearTimeout(selectionTimer);
  clearTimeout(copyTimer);
  current?.controller.abort();
  current = undefined;
  popup.hidden = true;
}

function configure() {
  if (closeConfig) return;
  hide();
  closeConfig = openConfigDialog(root, config, routes, () => {
    closeConfig = undefined;
    cache.clear();
  });
}

GM_registerMenuCommand('⚙ 打开配置菜单', configure);
GM_registerMenuCommand('⚠ 重置配置', () => {
  if (!confirm('重置当前站点的配置并清空自动线路缓存？')) return;
  closeConfig?.();
  hide();
  cache.clear();
  routes.reset();
  Object.assign(config, normalizeConfig());
  if (!saveConfig(config)) alert('无法保存，重置仅在本页生效。');
});

function setIcon(element: HTMLElement, image: string) {
  const mask = `url("${image}") no-repeat center / contain`;
  element.style.mask = mask;
  element.style.webkitMask = mask;
}

function searchLink(text: string, field: 'author' | 'tags') {
  const url = new URL(`${config.jmWebsiteUrl}/search/photos`);
  url.searchParams.set('main_tag', field === 'author' ? '2' : '3');
  url.searchParams.set('search_query', text);
  const link = document.createElement('a');
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = `搜索${field === 'author' ? '作者' : '标签'}「${text}」`;
  return link;
}

function renderDetails(album: JMAlbum) {
  const row = (label: string) => {
    const line = document.createElement('div');
    line.className = 'jm-detail-row';
    const key = document.createElement('span');
    key.className = 'jm-detail-label';
    key.textContent = label + ':';
    const item = document.createElement('span');
    item.className = 'jm-detail-value';
    line.append(key, item);
    details.append(line);
    return item;
  };
  const tags = (label: string, values: string[], field?: 'author' | 'tags') => {
    if (!values.length) return;
    const item = row(label);
    item.classList.add('jm-tags-container');
    for (const value of values) {
      const entry = field ? searchLink(value, field) : document.createElement('span');
      entry.className = 'jm-tag-item';
      entry.textContent = value;
      item.append(entry);
    }
  };
  tags('作者', album.author, 'author');
  tags('标签', album.tags, 'tags');
  tags('系列', album.works);
  tags('角色', album.actors);

  const stats = row('统计');
  stats.classList.add('jm-stats');
  const stat = (label: string, value: string, image: string) => {
    const entry = document.createElement('span');
    const symbol = document.createElement('span');
    symbol.setAttribute('aria-hidden', 'true');
    setIcon(symbol, image);
    entry.append(symbol, `${label}: ${value || 0}`);
    stats.append(entry);
  };
  stat('浏览', album.total_views, viewIcon);
  stat('喜欢', album.likes, likeIcon);
  stat('评论', album.comment_total, commentIcon);
  const date = new Date(Number(album.addtime) * 1000);
  if (date.getTime() > 0) row('上传于').textContent = date.toLocaleString();
  details.hidden = false;
}

function setStatus(image: string, type: string, message: string) {
  setIcon(icon, image);
  title.textContent = title.title = message;
  popup.dataset.state = type;
}

function resetCopy() {
  delete copy.dataset.feedback;
  setIcon(copyImage, copyIcon);
  copy.disabled = false;
  copy.title = '复制漫画名';
}

copy.onclick = async () => {
  const active = current;
  if (!active || copy.disabled) return;
  const text = title.textContent!;
  copy.disabled = true;
  let success = false;
  try {
    try {
      await GM_setClipboard(text, 'text');
    } catch {
      await navigator.clipboard.writeText(text);
    }
    success = true;
  } catch {
    /* notify the user below */
  }
  if (active !== current) return;
  setIcon(copyImage, success ? doneIcon : failIcon);
  copy.dataset.feedback = success ? 'success' : 'failure';
  copy.title = success ? '已复制' : '复制失败';
  copyTimer = window.setTimeout(resetCopy, 1600);
};

async function query(id: string, anchor: SelectionAnchor) {
  hide();
  const controller = new AbortController();
  const { signal } = controller;
  current = { id, anchor, controller, translationRect: watchTranslations(reposition, signal) };
  number.textContent = id;
  details.replaceChildren();
  details.hidden = true;
  title.href = `${config.jmWebsiteUrl}/album/${id}`;
  retry.hidden = true;
  copy.hidden = false;
  resetCopy();
  copy.disabled = true;
  setStatus(loadingIcon, 'loading', '加载中...');
  popup.hidden = false;
  positionPopup();

  const cached = cache.get(id);
  try {
    const album =
      cached && cached.expires > Date.now()
        ? cached.album
        : await routes.lookup(id, config, signal, (count) => {
            if (count > 1 && !signal.aborted)
              title.textContent = title.title = `第 ${count} 次尝试…`;
          });
    if (signal.aborted) return;
    if (album) {
      if (cached?.album !== album) {
        cache.set(id, { album, expires: Date.now() + 5 * 60_000 });
        if (cache.size > 32) cache.delete(cache.keys().next().value!);
      }
      setStatus(successIcon, 'done', album.name);
      copy.disabled = false;
      if (config.layout === 'details') renderDetails(album);
    } else {
      setStatus(warningIcon, 'missing', '未找到该编号');
    }
  } catch (error) {
    if (signal.aborted) return;
    const timedOut = error instanceof RequestError && error.kind === 'timeout';
    setStatus(failIcon, 'failed', timedOut ? '查询超时' : '线路暂不可用');
    retry.hidden = false;
  }
  copy.hidden = !retry.hidden;
  positionPopup();
}

retry.onclick = () => {
  if (current) void query(current.id, current.anchor);
};

function handleSelection(event: MouseEvent | KeyboardEvent) {
  if (closeConfig || event.target === host) return;
  if (
    event instanceof KeyboardEvent &&
    ![
      'Shift',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Home',
      'End',
      'PageUp',
      'PageDown',
    ].includes(event.key)
  )
    return;
  if (event instanceof MouseEvent && event.button !== 0) return;
  clearTimeout(selectionTimer);
  selectionTimer = window.setTimeout(
    () => {
      if (closeConfig) return;
      const selected = selectedId();
      if (!selected) return hide();
      if (current?.id === selected.id) {
        if (current.anchor.range !== selected.anchor.range) current.anchor = selected.anchor;
        positionPopup();
      } else {
        void query(selected.id, selected.anchor);
      }
    },
    event instanceof KeyboardEvent ? 100 : 10,
  );
}

document.addEventListener('mouseup', handleSelection);
document.addEventListener('keyup', handleSelection);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') hide();
});
window.addEventListener('pagehide', hide);

function positionPopup() {
  if (!current) return;
  placePopup(popup, current.anchor, current.translationRect());
}

let frame = 0;
function reposition() {
  if (!current || frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    positionPopup();
  });
}
window.addEventListener('resize', reposition);
// Document scrolling moves the absolutely positioned popup natively.
document.addEventListener(
  'scroll',
  (event) => {
    if (
      current &&
      event.target instanceof Element &&
      event.target.contains(current.anchor.range.startContainer)
    )
      reposition();
  },
  true,
);
// Fonts, copy feedback and wrapped titles can change the size after layout.
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(reposition).observe(popup);
