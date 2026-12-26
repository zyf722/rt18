import configHtml from './config-ui.html?raw';
import { normalizeApiSource, RequestError } from './api.ts';
import { normalizeWebsite, saveConfig, validTimeout, type Config } from './settings.ts';
import type { Routes } from './routes.ts';

export function openConfigDialog(
  root: ShadowRoot,
  config: Config,
  routes: Routes,
  onClose: () => void,
) {
  const container = document.createElement('div');
  container.innerHTML = configHtml;
  root.append(container);
  const get = <T extends HTMLElement>(id: string) => container.querySelector<T>(`#rt18-${id}`)!;
  const dialog = get<HTMLDialogElement>('config-dialog');
  const auto = get<HTMLInputElement>('auto');
  const info = get<HTMLButtonElement>('auto-info');
  const tip = get('auto-tip');
  const help = get('auto-help');
  const add = get<HTMLInputElement>('add-source-input');
  const timeout = get<HTMLInputElement>('config-timeout-input');
  const website = get<HTMLInputElement>('config-jm-url-input');
  const layout = get<HTMLSelectElement>('config-layout-select');
  const refresh = get<HTMLButtonElement>('refresh-sources-btn');
  const test = get<HTMLButtonElement>('test-sources-btn');
  const status = get('status');
  const sourceList = get('source-list');
  const template = get<HTMLTemplateElement>('source-row');
  const saved = get('save-status');
  const description = status.textContent;
  const controller = new AbortController();
  const { signal } = controller;
  const controls = get<HTMLFieldSetElement>('routes');

  let pinned = false;
  function showTip() {
    tip.hidden = false;
    const bounds = controls.parentElement!.getBoundingClientRect();
    const button = info.getBoundingClientRect();
    const above = button.top - bounds.top;
    tip.classList.toggle(
      'below',
      above < tip.offsetHeight + 8 && above < bounds.bottom - button.bottom,
    );
  }
  function hideTip() {
    tip.hidden = true;
    pinned = false;
  }
  help.onpointerenter = (event) => {
    if (event.pointerType === 'mouse') showTip();
  };
  help.onpointerleave = (event) => {
    if (event.pointerType === 'mouse' && root.activeElement !== info) hideTip();
  };
  info.onfocus = showTip;
  info.onblur = hideTip;
  info.onclick = () => {
    if (pinned) return hideTip();
    pinned = true;
    showTip();
  };

  function close() {
    if (signal.aborted) return;
    controller.abort();
    document.removeEventListener('keydown', onKey);
    if (dialog.open) dialog.close?.();
    container.remove();
    onClose();
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (tip.hidden) return close();
    event.preventDefault();
    hideTip();
  }
  get('config-close-btn').onclick = close;
  dialog.oncancel = close;
  document.addEventListener('keydown', onKey);

  function save() {
    const ok = saveConfig(config);
    saved.classList.toggle('failure', !ok);
    saved.textContent = ok ? '已保存' : '仅本页有效';
    saved.title = ok ? '' : '存储不可用，更改仅在本页有效。';
  }

  timeout.value = String(config.timeout);
  timeout.onchange = () => {
    if (validTimeout(timeout.valueAsNumber)) {
      config.timeout = timeout.valueAsNumber;
      save();
    } else {
      timeout.value = String(config.timeout);
      alert('超时应为 1000 到 30000 之间的整数，已恢复原值。');
    }
  };
  website.value = config.jmWebsiteUrl;
  website.onchange = () => {
    const url = normalizeWebsite(website.value);
    if (url) {
      config.jmWebsiteUrl = url;
      save();
    } else {
      alert('请填写不含账号、参数或片段的 HTTP(S) 地址，已恢复原值。');
    }
    website.value = config.jmWebsiteUrl;
  };
  function describeLayout() {
    get('layout-help').textContent =
      config.layout === 'details' ? '显示标题、作者、标签和统计信息。' : '仅显示编号和标题。';
  }
  layout.value = config.layout;
  describeLayout();
  layout.onchange = () => {
    config.layout = layout.value === 'compact' ? 'compact' : 'details';
    describeLayout();
    save();
  };

  function update() {
    if (!config.sources.length) config.auto = true;
    save();
    render();
  }

  function addSource(host: string) {
    status.classList.add('failure');
    if (!host) {
      status.textContent = '请输入有效的公开域名。';
    } else if (rows.has(host)) {
      status.textContent = '该域名已在线路列表中。';
    } else {
      config.excluded = config.excluded.filter((source) => source !== host);
      config.sources.push(host);
      add.value = '';
      update();
    }
  }
  get('add-source').onsubmit = (event) => {
    event.preventDefault();
    if (!controls.disabled) addSource(normalizeApiSource(add.value));
  };
  auto.onchange = () => {
    config.auto = auto.checked;
    update();
  };

  const rows = new Map<string, HTMLElement>();
  function row(host: string, index: number, list: string[]) {
    const li = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
    li.querySelector('span')!.textContent = host;
    rows.set(host, li.querySelector('small')!);
    const buttons = li.querySelectorAll('button');
    for (const button of buttons) button.setAttribute('aria-label', `${button.title} ${host}`);
    const [up, down, remove] = buttons;
    function move(to: number) {
      [list[to], list[index]] = [host, list[to]];
      // Preserve the chosen order while leaving untouched automatic routes dynamic.
      config.sources = list.slice(0, Math.max(config.sources.length, index + 1, to + 1));
      update();
      const actions = sourceList.children[to].querySelectorAll('button');
      const same = actions[to < index ? 0 : 1];
      (same.disabled ? actions[to < index ? 1 : 0] : same).focus();
    }
    up.disabled = index === 0;
    down.disabled = index === list.length - 1;
    up.onclick = () => move(index - 1);
    down.onclick = () => move(index + 1);
    remove.onclick = () => {
      if (!confirm(`确定删除线路 ${host} 吗？`)) return;
      config.sources = config.sources.filter((source) => source !== host);
      if (routes.automaticSources().includes(host)) config.excluded.push(host);
      update();
    };
    return li;
  }

  function render() {
    rows.clear();
    sourceList.replaceChildren(...routes.configuredSources(config).map(row));
    auto.checked = config.auto;
    auto.disabled = !config.sources.length;
    status.classList.toggle('failure', !rows.size);
    status.textContent = rows.size ? description : '无可用线路，请添加线路或重置配置。';
    refresh.title = routes.updatedAt ? `更新于 ${new Date(routes.updatedAt).toLocaleString()}` : '';
    test.title = `API 版本 ${routes.version}，线路测试仅检查设置接口`;
    test.disabled = !rows.size;
    refresh.disabled = !config.auto;
  }

  async function runAction(task: () => Promise<string>) {
    if (controls.disabled) return;
    controls.disabled = true;
    render();
    try {
      const message = await task();
      if (!signal.aborted) status.textContent = message;
    } catch {
      if (!signal.aborted) status.textContent = '请求失败，请稍后重试。';
    } finally {
      controls.disabled = false;
    }
  }

  refresh.onclick = () =>
    runAction(async () => {
      status.textContent = '正在获取最新线路…';
      const refreshed = await routes.refresh(config.timeout, true);
      if (!signal.aborted) render();
      return refreshed ? '已更新自动线路，手动线路保持不变。' : '获取失败，已保留现有线路。';
    });
  test.onclick = () =>
    runAction(async () => {
      const queue = [...rows.entries()];
      const total = queue.length;
      let completed = 0;
      let passed = 0;
      status.textContent = `正在测试 0 / ${total}…`;
      async function worker() {
        while (!signal.aborted && queue.length) {
          const [host, output] = queue.shift()!;
          const start = performance.now();
          try {
            await routes.check(host, config.timeout, signal);
            output.textContent = `可用（${Math.round(performance.now() - start)} ms）`;
            output.className = 'success';
            passed++;
          } catch (error) {
            if (signal.aborted) return;
            output.className = 'failure';
            output.textContent =
              error instanceof RequestError && error.kind === 'timeout' ? '超时' : '不可用';
          }
          status.textContent = `正在测试 ${++completed} / ${total}…`;
        }
      }
      await Promise.all([worker(), worker()]);
      return `${passed} / ${total} 条线路的设置接口可用，API 版本 ${routes.version}`;
    });

  render();
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
    dialog.focus();
  } else dialog.setAttribute('open', '');
  return close;
}
