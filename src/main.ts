import styles from './style.css?inline';
import configStyles from './config-style.css?inline';
import uiHtml from './ui.html?raw';
import loadingIcon from './icons/loading.svg';
import failIcon from './icons/fail.svg';
import successIcon from './icons/success.svg';
import warningIcon from './icons/warning.svg';
import doneIcon from './icons/done.svg';
import copyIcon from './icons/copy.svg';
import { GM_registerMenuCommand, GM_setClipboard } from '$';
import { RequestError, type JMAlbum } from './api.ts';
import { openConfigDialog } from './config.ts';
import { loadConfig, normalizeConfig, saveConfig } from './settings.ts';
import { Routes } from './routes.ts';

const config = loadConfig();
const routes = new Routes();
const host = document.createElement('div');
const root = host.attachShadow({ mode: 'closed' });
const style = document.createElement('style');
style.textContent = styles + configStyles;
root.innerHTML = uiHtml;
root.append(style);
document.documentElement.append(host);

// UI
const setSVGWithColor = (wrapper: HTMLDivElement, svgUrl: string, color: string) => {
  wrapper.style.backgroundColor = color;
  wrapper.style.mask = `url("${svgUrl}") no-repeat center`;
  wrapper.style.webkitMask = `url("${svgUrl}") no-repeat center`; // For compatibility
};

const popupWindow = root.getElementById('jm-popup') as HTMLDivElement;
const numberIcon = root.getElementById('jm-number-icon') as HTMLDivElement;
const numberText = root.getElementById('jm-number') as HTMLDivElement;
const titleText = root.getElementById('jm-title-text') as HTMLAnchorElement;
const titleLoadingText = root.getElementById('jm-title-loading') as HTMLDivElement;
const copyBtn = root.getElementById('jm-copy') as HTMLButtonElement;
const copyBtnIcon = root.getElementById('jm-copy-icon') as HTMLDivElement;

const detailsContainer = root.getElementById('jm-details-container') as HTMLDivElement;

setSVGWithColor(numberIcon, loadingIcon, 'black');

const populateDetails = (album: JMAlbum) => {
  detailsContainer.innerHTML = '';

  const createDetailRow = (field: string, value: string | string[]) => {
    const isValueArray = Array.isArray(value);
    if (!value || (isValueArray && value.length === 0)) return;

    const row = document.createElement('div');
    row.className = 'jm-detail-row';

    const labelSpan = document.createElement('span');
    labelSpan.className = 'jm-detail-label';
    labelSpan.textContent = `${field}:`;
    row.appendChild(labelSpan);

    const valueSpan = document.createElement('span');
    valueSpan.className = 'jm-detail-value';
    valueSpan.textContent = isValueArray ? value.join(', ') : value;
    if (isValueArray) {
      valueSpan.classList.add('jm-tags-container');
      valueSpan.innerHTML = '';
      value.forEach((tag) => {
        const tagSpan = document.createElement('span');
        tagSpan.className = 'jm-tag-item';
        tagSpan.textContent = tag;
        valueSpan.appendChild(tagSpan);
      });
    }
    row.appendChild(valueSpan);
    detailsContainer.appendChild(row);
  };

  if (config.layout === 'details') {
    createDetailRow('作者', album.author);
    createDetailRow('标签', album.tags);
    createDetailRow('系列', album.works);
    createDetailRow('角色', album.actors);
    createDetailRow(
      '统计',
      `浏览: ${album.total_views || 0} / 喜欢: ${album.likes || 0} / 评论: ${
        album.comment_total || 0
      }`,
    );
    if (album.addtime) {
      const date = new Date(parseInt(album.addtime) * 1000);
      createDetailRow('上传于', date.toLocaleString());
    }
    detailsContainer.style.display = 'grid';
  } else {
    detailsContainer.style.display = 'none';
  }
};

const toggleLoading = async (
  status: 'loading' | 'fail' | 'done' | 'warning',
  albumOrMessage?: JMAlbum | string | null,
  link?: string,
) => {
  let numberIconUrl = loadingIcon;
  let numberTextColor = 'black';
  let titleTextColor: string | null = 'gray';

  detailsContainer.style.display = 'none';

  if (status === 'fail') {
    numberIconUrl = failIcon;
    numberTextColor = 'red';
    titleText.textContent = titleText.title =
      typeof albumOrMessage === 'string' ? albumOrMessage : '获取信息失败';
  } else if (status === 'done' && albumOrMessage && typeof albumOrMessage !== 'string') {
    const album = albumOrMessage as JMAlbum;
    numberIconUrl = successIcon;
    numberTextColor = 'green';
    titleTextColor = null;
    titleText.textContent = titleText.title = album.name;
    populateDetails(album);
  } else if (status === 'warning') {
    numberIconUrl = warningIcon;
    numberTextColor = 'orange';
    titleText.textContent = titleText.title =
      typeof albumOrMessage === 'string' ? albumOrMessage : '发生错误';
  } else if (status === 'loading') {
    titleText.textContent = titleText.title = '加载中...';
  }

  setSVGWithColor(numberIcon, numberIconUrl, numberTextColor);
  numberText.style.color = numberTextColor;

  const isLoading = status === 'loading';
  titleLoadingText.style.display = isLoading ? 'inline' : 'none';

  titleText.style.display = !isLoading ? 'inline' : 'none';
  titleText.style.color = titleTextColor || '';

  if (link) {
    titleText.href = link;
  } else {
    titleText.removeAttribute('href');
  }
};

setSVGWithColor(copyBtnIcon, copyIcon, 'dodgerblue');

const disableCopyBtn = (status: boolean) => {
  copyBtn.disabled = status;
  copyBtn.style.pointerEvents = status ? 'none' : 'auto';
  copyBtnIcon.style.backgroundColor = status ? 'gray' : 'dodgerblue';
};
disableCopyBtn(true);

const copyToClipboard = async () => {
  const textToCopy = titleText.innerText;
  try {
    GM_setClipboard(textToCopy, 'text');
  } catch {
    await navigator.clipboard?.writeText(textToCopy);
  }

  copyBtn.style.pointerEvents = 'none';
  copyBtnIcon.classList.toggle('jm-copy-icon-hide');
  setTimeout(() => {
    copyBtnIcon.classList.toggle('jm-copy-icon-hide');
    setSVGWithColor(copyBtnIcon, doneIcon, 'dodgerblue');
  }, 250);
  setTimeout(() => {
    copyBtnIcon.classList.toggle('jm-copy-icon-hide');
    setTimeout(() => {
      setSVGWithColor(copyBtnIcon, copyIcon, 'dodgerblue');
      copyBtnIcon.classList.toggle('jm-copy-icon-hide');
      copyBtn.style.pointerEvents = 'auto';
    }, 250);
  }, 1500);
};
copyBtn.addEventListener('click', copyToClipboard);

let closeConfig: (() => void) | undefined;
let request: AbortController | undefined;

function hide() {
  request?.abort();
  popupWindow.style.display = 'none';
  disableCopyBtn(true);
}

function configure() {
  if (closeConfig) return;
  hide();
  closeConfig = openConfigDialog(root, config, routes, () => {
    closeConfig = undefined;
  });
}

GM_registerMenuCommand('⚙ 打开配置菜单', configure);
GM_registerMenuCommand('⚠ 重置配置', () => {
  if (!confirm('重置当前站点的配置并清空自动线路缓存？')) return;
  closeConfig?.();
  hide();
  routes.reset();
  Object.assign(config, normalizeConfig());
  if (!saveConfig(config)) alert('无法保存，重置仅在本页生效。');
});

const showPopup = async (event: MouseEvent | KeyboardEvent) => {
  if (closeConfig || event.target === host) return;
  hide();
  const selectedText = window.getSelection();
  if (selectedText && selectedText.toString().trim() !== '') {
    const number = parseInt(selectedText.toString().replace(/\D/g, ''));
    if (popupWindow.style.display !== 'grid' && !Number.isNaN(number)) {
      if (selectedText.rangeCount === 0) return;

      const range = selectedText.getRangeAt(0);
      const activeEl = document.activeElement as HTMLElement;
      const rect =
        activeEl?.tagName === 'TEXTAREA' || activeEl?.tagName === 'INPUT'
          ? activeEl.getBoundingClientRect()
          : range.getBoundingClientRect();
      const scrollTop = document.documentElement.scrollTop || document.body.scrollTop;
      let top = Math.floor(scrollTop + rect.top + rect.height);
      const left = Math.floor(rect.left);
      if (top === 0 && left === 0 && rect.width === 0 && rect.height === 0) return;

      popupWindow.style.left = `${left}px`;
      popupWindow.style.top = `${top}px`;
      numberText.textContent = number.toString();
      numberText.style.color = '';
      popupWindow.style.display = 'grid';

      // nbnhhsh 兼容
      const nbnhhsh = document.getElementsByClassName('nbnhhsh-box nbnhhsh-box-pop')[0] as
        HTMLElement | undefined;
      const originalNbnhhshTop = nbnhhsh ? parseInt(nbnhhsh.style.top) : NaN;
      const nbnhhshAdjust = () => {
        if (nbnhhsh) {
          const popupHeight = popupWindow.offsetHeight;
          const offset = popupHeight > 80 ? popupHeight + 10 : 80;

          if (!isNaN(originalNbnhhshTop)) {
            nbnhhsh.style.top = `${originalNbnhhshTop + offset}px`;
          } else {
            const rectNbnhhsh = nbnhhsh.getBoundingClientRect();
            const scrollTopNbnhhsh = document.documentElement.scrollTop || document.body.scrollTop;
            nbnhhsh.style.top = `${scrollTopNbnhhsh + rectNbnhhsh.top + offset}px`;
          }
        }
      };

      toggleLoading('loading');
      nbnhhshAdjust();

      const controller = new AbortController();
      request = controller;
      const { signal } = controller;
      try {
        const albumData = await routes.lookup(String(number), config, signal);
        if (signal.aborted) return;
        if (albumData) {
          toggleLoading('done', albumData, `${config.jmWebsiteUrl}/album/${albumData.id}`);
          disableCopyBtn(false);
        } else {
          toggleLoading('warning', '未找到该编号');
        }
      } catch (error) {
        if (signal.aborted) return;
        const timedOut = error instanceof RequestError && error.kind === 'timeout';
        toggleLoading('fail', timedOut ? '查询超时' : '线路暂不可用');
      }
      nbnhhshAdjust();
    }
  }
};

const _showPopup = (event: MouseEvent | KeyboardEvent) => {
  setTimeout(() => {
    void showPopup(event);
  }, 1);
};

document.addEventListener('mouseup', _showPopup);
document.addEventListener('keyup', _showPopup);
