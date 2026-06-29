import configHtml from './config-ui.html?raw';
import './config-style.css';
import {
  FALLBACK_API_SOURCES,
  JMFetchAlbumInfo,
  fetchLatestApiSources,
  isDefaultApiSources,
  normalizeApiSources,
} from './api';
import type { JMAlbum } from './api';

interface Config {
  sources: string[];
  timeout: number;
  jmWebsiteUrl: string;
  layout: 'compact' | 'details';
}

const CONFIG_STORAGE_KEY = 'rt18_config';

const defaultConfig: Config = {
  sources: [...FALLBACK_API_SOURCES],
  timeout: 5000,
  jmWebsiteUrl: 'https://18comic.vip',
  layout: 'details',
};

let hasTriedAutoRefreshSources = false;
let autoRefreshSourcesPromise: Promise<string[] | null> | null = null;

const normalizeConfig = (candidate: Partial<Config>): Config => {
  const timeout =
    typeof candidate.timeout === 'number' && candidate.timeout > 0
      ? candidate.timeout
      : defaultConfig.timeout;

  return {
    sources: Array.isArray(candidate.sources)
      ? normalizeApiSources(candidate.sources)
      : [...defaultConfig.sources],
    timeout,
    jmWebsiteUrl:
      typeof candidate.jmWebsiteUrl === 'string' && candidate.jmWebsiteUrl.trim()
        ? candidate.jmWebsiteUrl
        : defaultConfig.jmWebsiteUrl,
    layout:
      candidate.layout === 'compact' || candidate.layout === 'details'
        ? candidate.layout
        : defaultConfig.layout,
  };
};

const loadConfig = (): Config => {
  try {
    const configString = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (configString) {
      return normalizeConfig(JSON.parse(configString) as Partial<Config>);
    }
  } catch {
    localStorage.removeItem(CONFIG_STORAGE_KEY);
  }

  return { ...defaultConfig, sources: [...defaultConfig.sources] };
};

export const config = loadConfig();
export let isConfigDialogOpen = false;

const saveConfig = () => {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
};

const getSourceRefreshTimeout = () => Math.min(Math.max(config.timeout, 3000), 10000);

const refreshLatestApiSources = async () => {
  if (!autoRefreshSourcesPromise) {
    autoRefreshSourcesPromise = fetchLatestApiSources(getSourceRefreshTimeout()).finally(() => {
      autoRefreshSourcesPromise = null;
    });
  }

  return autoRefreshSourcesPromise;
};

export const resolveApiSources = async (forceRefresh = false) => {
  const shouldRefresh =
    forceRefresh ||
    (!hasTriedAutoRefreshSources &&
      (config.sources.length === 0 || isDefaultApiSources(config.sources)));

  if (shouldRefresh) {
    hasTriedAutoRefreshSources = true;
    const latestSources = await refreshLatestApiSources();
    if (latestSources && latestSources.length > 0) {
      config.sources = latestSources;
      saveConfig();
      return latestSources;
    }
  }

  if (config.sources.length > 0) {
    return config.sources;
  }

  return [...FALLBACK_API_SOURCES];
};

export const resetConfig = () => {
  if (confirm('确定要重置所有配置吗？')) {
    localStorage.removeItem(CONFIG_STORAGE_KEY);
    alert('配置已重置为默认值，请刷新页面以应用更改。');
  }
};

export const openConfigDialog = () => {
  const dialogContainerId = 'rt18-config-dialog-container';
  let dialogContainer = document.getElementById(dialogContainerId);

  if (dialogContainer) {
    dialogContainer.style.display = 'flex';
    isConfigDialogOpen = true;
    return;
  }

  dialogContainer = document.createElement('div');
  dialogContainer.id = dialogContainerId;
  dialogContainer.innerHTML = configHtml;
  document.body.appendChild(dialogContainer);

  isConfigDialogOpen = true;

  const closeButton = document.getElementById('rt18-config-close-btn') as HTMLButtonElement;
  const sourceList = document.getElementById('rt18-source-list') as HTMLUListElement;
  const addSourceInput = document.getElementById('rt18-add-source-input') as HTMLInputElement;
  const addSourceButton = document.getElementById('rt18-add-source-btn') as HTMLElement;
  const timeoutInput = document.getElementById('rt18-config-timeout-input') as HTMLInputElement;
  const jmWebsiteUrlInput = document.getElementById('rt18-config-jm-url-input') as HTMLInputElement;
  const layoutSelect = document.getElementById('rt18-config-layout-select') as HTMLSelectElement;
  const refreshSourcesButton = document.getElementById(
    'rt18-refresh-sources-btn',
  ) as HTMLButtonElement;
  const testSourcesButton = document.getElementById('rt18-test-sources-btn') as HTMLButtonElement;

  if (timeoutInput) {
    timeoutInput.value = String(config.timeout);

    timeoutInput.addEventListener('change', () => {
      const newTimeout = parseInt(timeoutInput.value, 10);
      if (!isNaN(newTimeout) && newTimeout > 0) {
        config.timeout = newTimeout;
        saveConfig();
      } else {
        timeoutInput.value = String(config.timeout);
        alert('请输入有效的超时毫秒数。');
      }
    });
  }

  if (jmWebsiteUrlInput) {
    jmWebsiteUrlInput.value = config.jmWebsiteUrl;

    jmWebsiteUrlInput.addEventListener('change', () => {
      const newUrl = jmWebsiteUrlInput.value.trim();
      if (!newUrl) {
        jmWebsiteUrlInput.value = config.jmWebsiteUrl;
        alert('URL 不能为空。');
        return;
      }

      try {
        new URL(newUrl);
        config.jmWebsiteUrl = newUrl;
        saveConfig();
      } catch {
        jmWebsiteUrlInput.value = config.jmWebsiteUrl;
        alert('请输入有效的 URL。');
      }
    });
  }

  if (layoutSelect) {
    layoutSelect.value = config.layout;

    layoutSelect.addEventListener('change', () => {
      const newLayout = layoutSelect.value as 'compact' | 'details';
      if (newLayout === 'compact' || newLayout === 'details') {
        config.layout = newLayout;
        saveConfig();
      } else {
        layoutSelect.value = config.layout;
      }
    });
  }

  const renderSourceList = () => {
    sourceList.innerHTML = '';
    config.sources.forEach((source, index) => {
      const listItem = document.createElement('li');
      listItem.className = 'rt18-source-list-item';

      const sourceText = document.createElement('span');
      sourceText.className = 'rt18-source-text';
      sourceText.textContent = source;
      listItem.appendChild(sourceText);

      const controlsContainer = document.createElement('div');
      controlsContainer.className = 'rt18-source-controls';

      const upButton = document.createElement('button');
      upButton.type = 'button';
      upButton.className = 'rt18-config-button rt18-source-button';
      upButton.textContent = '↑';
      if (index === 0) {
        upButton.disabled = true;
      } else {
        upButton.addEventListener('click', () => {
          const temp = config.sources[index];
          config.sources[index] = config.sources[index - 1];
          config.sources[index - 1] = temp;
          saveConfig();
          renderSourceList();
        });
      }

      const downButton = document.createElement('button');
      downButton.type = 'button';
      downButton.className = 'rt18-config-button rt18-source-button';
      downButton.textContent = '↓';
      if (index === config.sources.length - 1) {
        downButton.disabled = true;
      } else {
        downButton.addEventListener('click', () => {
          const temp = config.sources[index];
          config.sources[index] = config.sources[index + 1];
          config.sources[index + 1] = temp;
          saveConfig();
          renderSourceList();
        });
      }

      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'rt18-config-button rt18-source-button rt18-source-button-delete';
      deleteButton.textContent = '删除';
      deleteButton.addEventListener('click', () => {
        if (confirm(`确定删除源 "${source}" 吗？`)) {
          config.sources.splice(index, 1);
          saveConfig();
          renderSourceList();
        }
      });

      controlsContainer.appendChild(upButton);
      controlsContainer.appendChild(downButton);
      controlsContainer.appendChild(deleteButton);
      listItem.appendChild(controlsContainer);
      sourceList.appendChild(listItem);
    });
  };

  addSourceButton.addEventListener('click', () => {
    const newSources = normalizeApiSources([addSourceInput.value]);
    const newSource = newSources[0];
    if (newSource && !config.sources.includes(newSource)) {
      config.sources.push(newSource);
      saveConfig();
      renderSourceList();
      addSourceInput.value = '';
    }
  });

  refreshSourcesButton.addEventListener('click', async () => {
    refreshSourcesButton.disabled = true;
    refreshSourcesButton.textContent = '刷新中...';

    const latestSources = await fetchLatestApiSources(getSourceRefreshTimeout());
    if (latestSources && latestSources.length > 0) {
      config.sources = latestSources;
      saveConfig();
      renderSourceList();
      alert('已刷新为最新线路。');
    } else {
      alert('获取最新线路失败，保留当前配置。');
    }

    refreshSourcesButton.textContent = '刷新最新线路';
    refreshSourcesButton.disabled = false;
  });

  testSourcesButton.addEventListener('click', async () => {
    testSourcesButton.textContent = '测试中...';
    testSourcesButton.disabled = true;

    const failedSourceUrls: string[] = [];
    const listItems = sourceList.children;

    for (let i = 0; i < listItems.length; i++) {
      const listItem = listItems[i] as HTMLLIElement;
      const sourceTextSpan = listItem.querySelector('.rt18-source-text') as HTMLSpanElement;
      sourceTextSpan?.classList.remove('success', 'failure');
    }

    const testPromises = config.sources.map(async (sourceUrl, index) => {
      let attempts = 0;
      let success = false;
      const listItem = listItems[index] as HTMLLIElement | undefined;
      const sourceTextSpan = listItem?.querySelector('.rt18-source-text') as HTMLSpanElement | null;

      while (attempts < 3 && !success) {
        attempts++;
        const album = await new Promise<JMAlbum | null>((resolve) => {
          JMFetchAlbumInfo(sourceUrl, '83981', resolve, { timeout: 5000 });
        });
        success = Boolean(album && album.id && album.id.toString() === '83981');
      }

      if (sourceTextSpan) {
        sourceTextSpan.classList.add(success ? 'success' : 'failure');
      }

      if (!success) {
        failedSourceUrls.push(sourceUrl);
      }
    });

    await Promise.all(testPromises);

    testSourcesButton.textContent = '测试所有源';
    testSourcesButton.disabled = false;

    if (failedSourceUrls.length > 0) {
      const confirmRemove = confirm(
        `以下源似乎已失效或无法访问，是否要移除它们？\n\n${failedSourceUrls.join('\n')}`,
      );
      if (confirmRemove) {
        config.sources = config.sources.filter((source) => !failedSourceUrls.includes(source));
        saveConfig();
        renderSourceList();
        alert('已移除失效的源。');
      } else {
        alert('未移除任何源。失效的源仍标记为红色。');
      }
    } else {
      alert('所有源均测试通过！');
    }
  });

  renderSourceList();

  closeButton.addEventListener('click', () => {
    if (dialogContainer) {
      dialogContainer.style.display = 'none';
      dialogContainer.remove();
      isConfigDialogOpen = false;
    }
  });
};
