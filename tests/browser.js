// Run through playwright-cli run-code --filename=tests/browser.js after npm run build.
async function testUserScript(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://fixture.invalid/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><style>
      button, input, dialog {display:none!important} #jm-popup {color:red!important}
      p {margin:20px} #first {text-align:right} #second {position:absolute;bottom:0;right:0}
      </style><p id="first">JM 00123</p><p id="second">４ ５ ６</p>
      <p id="other">789</p><p id="phone">13800000000</p>
      <div class="nbnhhsh-box nbnhhsh-box-pop" style="position:absolute;top:55px;right:0;width:140px;height:60px"></div>`,
    }),
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 360, height: 500 });
  await page.goto('https://fixture.invalid/');
  // Record the closed shadow root for assertions, emulate a userscript manager.
  await page.evaluate(() => {
    window.pending = [];
    window.commands = [];
    window.copied = [];
    window.storage = {};
    window.GM_getValue = (key, fallback) => storage[key] ?? fallback;
    window.GM_setValue = (key, value) => {
      if (window.denyStorage) throw Error('Storage disabled');
      storage[key] = value;
    };
    window.GM_setClipboard = (value) => {
      if (window.denyClipboard) throw Error('not supported');
      copied.push(value);
    };
    window.GM_registerMenuCommand = (name, fn) => commands.push(fn);
    window.GM_xmlhttpRequest = (request) => {
      pending.push(request);
      return {
        abort() {
          request.cancelled = true;
          request.onabort();
        },
      };
    };
    window.confirm = () => true;
    window.alert = () => {};
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (options) {
      return (window.ui = attach.call(this, options));
    };
    delete Element.prototype.checkVisibility;
    delete Selection.prototype.empty;
  });
  await page.addScriptTag({ path: 'dist/rt18.user.js' });
  // Only the test fixture needs an encoder. Production uses its bundled modules.
  await page.addScriptTag({ path: 'node_modules/crypto-js/crypto-js.js' });
  const result = await page.evaluate(async () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 40));
    const checks = [];
    const check = (ok, label) => {
      if (!ok) throw Error(label);
      checks.push(label);
    };
    const get = (id) => ui.getElementById(id);
    const inView = (node) => {
      const r = node.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.height > 0 &&
        r.top >= 0 &&
        r.bottom <= innerHeight &&
        r.left >= 0 &&
        r.right <= innerWidth
      );
    };
    async function select(id) {
      const p = document.getElementById(id);
      getSelection().selectAllChildren(p);
      p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await wait();
    }
    const albums = () => pending.filter((req) => req.url.includes('/album?'));
    function reply(req, id) {
      const ts = req.headers.tokenparam.split(',')[0];
      const c = CryptoJS;
      const payload = {
        id,
        name: 'test <b>title</b> ' + id,
        author: ['测试作者', 'A&B + 50% #1'],
        tags: ['<标签>', '示例?&main_tag=0'],
        addtime: 'bad',
      };
      const data = c.AES.encrypt(
        JSON.stringify(payload),
        c.enc.Utf8.parse(c.MD5(ts + '185Hcomic3PAPP7R').toString()),
        { mode: c.mode.ECB },
      ).toString();
      req.onload({ status: 200, responseText: JSON.stringify({ code: 200, data }) });
    }

    check(commands.length === 2 && !pending.length, 'startup without network or external CryptoJS');
    const popup = get('jm-popup');
    const title = get('jm-title-text');
    await select('phone');
    check(!pending.length && popup.hidden, 'long numeric selection ignored');
    await select('first');
    check(inView(popup) && get('jm-number').textContent === '123', 'narrow screen right edge');
    check(popup.getBoundingClientRect().top >= 115, 'no overlap with nbnhhsh');
    await select('second');
    check(albums()[0].cancelled && albums().length === 2, 'obsolete request cancelled');
    reply(albums()[1], 456);
    reply(albums()[0], 123);
    await wait();
    check(
      inView(popup) && title.href.endsWith('/album/456') && !title.querySelector('b'),
      'new result wins, text escaped and popup in view',
    );
    check(!popup.textContent.includes('Invalid Date'), 'invalid timestamp omitted');
    const css = (el) => getComputedStyle(el);
    check(
      css(popup).borderRadius === '0px' &&
        css(popup).padding === '10px' &&
        css(popup).backgroundColor === 'rgb(255, 255, 255)' &&
        css(popup).boxShadow.startsWith('rgba(0, 0, 0, 0.2) 0px 4px 8px') &&
        css(get('jm-number')).color === 'rgb(0, 128, 0)' &&
        css(get('jm-number')).fontSize === '18px' &&
        css(get('jm-copy')).gridRow === '1 / 3' &&
        css(title).textOverflow === 'ellipsis' &&
        !get('jm-options'),
      'original square popup, green number, two-row copy and single-line title',
    );
    const label = popup.querySelector('.jm-detail-label');
    const tags = popup.querySelector('.jm-tags-container');
    check(
      tags.getBoundingClientRect().top > label.getBoundingClientRect().top &&
        css(tags.firstChild).borderRadius === '2px',
      'original stacked labels and tags',
    );
    const links = [...popup.querySelectorAll('a.jm-tag-item')];
    check(
      links.length === 4 &&
        links.every((a, index) => {
          const url = new URL(a.href);
          return (
            a.target === '_blank' &&
            a.relList.contains('noopener') &&
            a.relList.contains('noreferrer') &&
            url.origin === 'https://18comic.vip' &&
            url.pathname === '/search/photos' &&
            url.searchParams.get('main_tag') === (index < 2 ? '2' : '3') &&
            url.searchParams.get('search_query') === a.textContent &&
            url.searchParams.size === 2 &&
            !a.childElementCount &&
            !url.hash
          );
        }),
      'every author and tag links to its own encoded search',
    );
    const stats = popup.querySelectorAll('.jm-stats > span');
    check(
      stats.length === 3 &&
        [...stats].every((entry, i) => {
          const symbol = entry.firstElementChild;
          return (
            symbol.getAttribute('aria-hidden') === 'true' &&
            css(symbol).maskImage !== 'none' &&
            symbol.offsetWidth === 14 &&
            entry.textContent === ['浏览: 0', '喜欢: 0', '评论: 0'][i]
          );
        }),
      'view, like and comment icons keep readable labels and zero counts',
    );
    get('jm-copy').click();
    await wait();
    check(copied[0] === 'test <b>title</b> 456', 'copy current title only');
    await select('second');
    check(albums().length === 2, 'same selection deduplicated');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    check(popup.hidden, 'escape closes popup');
    await select('second');
    check(albums().length === 2 && title.href.endsWith('/456'), 'in-memory result cache');
    await select('other');
    albums().at(-1).ontimeout();
    await wait();
    check(
      title.textContent.includes('第 2 次') && title.href.endsWith('/789'),
      'visible progress and website link during failover',
    );
    albums().at(-1).onload({ status: 200, responseText: '{"code":200,"data":[]}' });
    await wait();
    check(
      title.textContent.includes('未找到') &&
        get('jm-copy').disabled &&
        title.href.endsWith('/789'),
      'missing ID with web fallback',
    );

    commands[0]();
    commands[0]();
    const dialog = get('rt18-config-dialog');
    check(
      popup.hidden &&
        inView(dialog) &&
        inView(get('rt18-config-close-btn')) &&
        ui.querySelectorAll('dialog').length === 1,
      'menu opens in small viewport without modern selection APIs',
    );
    const list = get('rt18-source-list');
    check(
      get('rt18-auto').disabled &&
        get('rt18-auto').checked &&
        get('rt18-auto-tip').hidden &&
        get('rt18-auto-info').getAttribute('aria-describedby') === 'rt18-auto-tip',
      'automatic-only mode explains the checked default',
    );
    const content = dialog.querySelector('.rt18-config-body');
    const prefs = dialog.querySelector('.rt18-preferences');
    check(
      css(dialog).borderRadius === '8px' &&
        css(dialog).outlineStyle === 'none' &&
        dialog.querySelectorAll('ol').length === 1 &&
        prefs.getBoundingClientRect().top >= get('rt18-routes').getBoundingClientRect().bottom &&
        content.scrollHeight > content.clientHeight &&
        content.scrollWidth <= content.clientWidth,
      'single column settings with vertical scrolling on narrow screens',
    );
    content.scrollTop = content.scrollHeight;
    check(
      inView(get('rt18-config-close-btn')) && inView(get('rt18-config-layout-select')),
      'close button stays visible while scrolling to the last field',
    );
    content.scrollTop = 0;
    const first = list.firstChild.querySelector('.rt18-source-text').textContent;
    list.firstChild.querySelectorAll('button')[1].click();
    check(list.children[1].textContent.includes(first), 'arrow reorders automatic source');
    check(list.children[1].contains(ui.activeElement), 'keyboard focus follows moved source');
    list.children[1].querySelector('.rt18-source-button-delete').click();
    check(!list.textContent.includes(first), 'removed automatic source stays removed');
    get('rt18-add-source-input').value = 'a'.repeat(60) + '.example.org';
    get('rt18-add-source-btn').click();
    check(
      list.scrollWidth <= list.clientWidth &&
        content.scrollWidth <= content.clientWidth &&
        get('rt18-save-status').textContent === '已保存',
      'long host wraps without hiding actions',
    );
    commands[1]();
    commands[0]();
    get('rt18-add-source-input').value = 'https://EXAMPLE.org/';
    get('rt18-add-source-btn').click();
    check(get('rt18-source-list').textContent.includes('example.org'), 'custom route added');
    check(!get('rt18-auto').disabled, 'manual routes unlock the auto option');
    get('rt18-auto').click();
    const layout = get('rt18-config-layout-select');
    layout.value = 'compact';
    window.denyStorage = true;
    layout.dispatchEvent(new Event('change'));
    check(get('rt18-save-status').textContent === '仅本页有效', 'storage failure is visible');
    window.denyStorage = false;
    const timeout = get('rt18-config-timeout-input');
    timeout.value = '4000';
    timeout.dispatchEvent(new Event('change'));
    check(get('rt18-save-status').textContent === '已保存', 'save status recovers');
    check(get('rt18-layout-help').textContent.includes('仅显示'), 'compact layout description');
    const website = get('rt18-config-jm-url-input');
    website.value = 'javascript:alert(1)';
    website.dispatchEvent(new Event('change'));
    check(website.value === 'https://18comic.vip', 'invalid link rejected');
    get('rt18-test-sources-btn').click();
    const probe = pending.at(-1);
    check(
      probe.url === 'https://example.org/setting' && probe.timeout === 4000,
      'test uses neutral setting endpoint and configured timeout',
    );
    get('rt18-config-close-btn').click();
    check(probe.cancelled && !get('rt18-config-dialog'), 'closing menu cancels probes');
    await select('first');
    check(albums().at(-1).url === 'https://example.org/album?id=123', 'manual-only mode');
    albums().at(-1).onerror();
    await wait();
    check(!get('jm-retry').hidden && get('jm-copy').hidden, 'error offers retry');
    get('jm-retry').click();
    reply(albums().at(-1), 123);
    await wait();
    check(
      get('jm-details-container').hidden && title.href.endsWith('/123'),
      'retry succeeds in compact layout',
    );
    commands[0]();
    check(get('rt18-config-layout-select').value === 'compact', 'menu retains preferences');
    commands[1]();
    commands[0]();
    check(
      get('rt18-source-list').children.length === 5 && get('rt18-auto').checked,
      'reset immediately applied',
    );
    return checks;
  });
  if (errors.length) throw Error(errors.join(', '));
  await page.evaluate(() => (document.body.style.visibility = 'hidden'));
  const point = (selector) =>
    page.evaluate((selector) => {
      const node = ui.querySelector(selector);
      const rect = node.getBoundingClientRect();
      return [rect.left + rect.width / 2, rect.top + rect.height / 2];
    }, selector);
  const checkTip = async (visible) => {
    await page.evaluate((visible) => {
      const info = ui.getElementById('rt18-auto-info');
      const tip = ui.getElementById('rt18-auto-tip');
      const content = ui.querySelector('.rt18-config-body').getBoundingClientRect();
      const r = tip.getBoundingClientRect();
      if (tip.hidden === visible || !ui.getElementById('rt18-auto').checked)
        throw Error('Info button must only toggle the tooltip');
      if (
        visible &&
        (r.top < content.top ||
          r.bottom > content.bottom ||
          r.left < content.left ||
          r.right > content.right ||
          r.width === 0 ||
          !tip.textContent.includes('手动线路') ||
          info.closest('label'))
      )
        throw Error('Tooltip is clipped or inside the checkbox label');
    }, visible);
  };
  await page.screenshot({ path: 'output/playwright/settings-small.png' });
  await page.mouse.click(...(await point('#rt18-auto-info')));
  await checkTip(true);
  await page.screenshot({ path: 'output/playwright/settings-help-small.png' });
  await page.mouse.click(...(await point('#rt18-auto-info')));
  await checkTip(false);
  await page.mouse.move(0, 0);
  result.push('narrow tooltip can be opened and dismissed without toggling the checkbox');
  await page.setViewportSize({ width: 1024, height: 840 });
  const clip = await page.evaluate(() => {
    const dialog = ui.querySelector('dialog').getBoundingClientRect();
    const routes = ui.getElementById('rt18-routes').getBoundingClientRect();
    const prefs = ui.querySelector('.rt18-preferences').getBoundingClientRect();
    const content = ui.querySelector('.rt18-config-body');
    if (
      dialog.width < 800 ||
      routes.right > prefs.left ||
      routes.top !== prefs.top ||
      content.scrollWidth > content.clientWidth ||
      content.scrollHeight > content.clientHeight
    )
      throw Error('Two columns must fit the desktop dialog');
    return {
      x: dialog.x - 24,
      y: dialog.y - 24,
      width: dialog.width + 48,
      height: dialog.height + 48,
    };
  });
  result.push('desktop settings fit in two columns');
  await page.screenshot({
    path: 'output/playwright/settings.png',
    clip,
  });
  await page.mouse.move(...(await point('#rt18-auto-info')));
  await checkTip(true);
  await page.screenshot({ path: 'output/playwright/settings-help.png', clip });
  await page.evaluate(() => ui.querySelector('dialog').focus());
  await page.mouse.move(0, 0);
  await checkTip(false);
  await page.evaluate(() => ui.getElementById('rt18-auto-info').focus());
  await checkTip(true);
  await page.keyboard.press('Escape');
  await checkTip(false);
  result.push('tooltip supports hover, focus and Escape without closing the dialog');
  await page.evaluate(async () => {
    const start = pending.length;
    ui.getElementById('rt18-test-sources-btn').click();
    const status = ui.getElementById('rt18-status');
    if (!ui.getElementById('rt18-routes').disabled || pending.length - start !== 2)
      throw Error('Probes should lock route edits and start two workers');
    for (let i = 0; i < 5; i++) {
      const req = pending[start + i];
      if (i === 1) req.ontimeout();
      else if (i === 3) req.onerror();
      else
        req.onload({
          status: 200,
          responseText: JSON.stringify({ code: 200, data: { jm3_version: '2.1.15' } }),
        });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (
      ui.getElementById('rt18-routes').disabled ||
      !status.textContent.startsWith('3 / 5') ||
      ui.querySelectorAll('#rt18-source-list small.success').length !== 3 ||
      ui.querySelectorAll('#rt18-source-list small.failure').length !== 2
    )
      throw Error('Test results should distinguish failures and display the total');
    if (
      ui.querySelector('dialog').textContent.includes('\u00b7') ||
      [...ui.querySelectorAll('dialog [title]')].some((control) => control.title.includes('\u00b7'))
    )
      throw Error('UI labels contain a middle dot');
  });
  result.push('route test progress and per-host results');
  await page.screenshot({ path: 'output/playwright/settings-results.png', clip });
  for (const width of [761, 760, 481, 480, 360, 320]) {
    await page.setViewportSize({ width, height: 640 });
    await page.evaluate(() => {
      for (const selector of [
        'dialog',
        '.rt18-config-body',
        '#rt18-source-list',
        '.rt18-config-header',
      ]) {
        const element = ui.querySelector(selector);
        if (element.scrollWidth > element.clientWidth)
          throw Error(selector + ' overflows at ' + innerWidth);
      }
    });
  }
  result.push('probe results fit across both layout breakpoints and at 320px');
  await page.screenshot({ path: 'output/playwright/settings-narrow.png' });
  await page.setViewportSize({ width: 1024, height: 840 });
  await page.evaluate(() => {
    document.body.style.visibility = '';
    const website = ui.getElementById('rt18-config-jm-url-input');
    website.value = 'https://library.example/jm/';
    website.dispatchEvent(new Event('change'));
    ui.querySelector('dialog').focus();
  });
  await page.keyboard.press('Tab');
  if (!(await page.evaluate(() => ui.activeElement === ui.getElementById('rt18-config-close-btn'))))
    throw Error('Tab should move focus from the dialog to the close button');
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    if (ui.querySelector('dialog')) throw Error('Escape should close the modal');
    document.querySelectorAll('body > :not(#first)').forEach((node) => node.remove());
    const sample = document.getElementById('first');
    sample.textContent = 'JM 123456';
    sample.style = 'text-align:left;margin:40px';
    getSelection().selectAllChildren(sample);
  });
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => pending.at(-1)?.url.endsWith('/album?id=123456'));
  await page.evaluate(() => {
    const request = pending.at(-1);
    const ts = request.headers.tokenparam.split(',')[0];
    const c = CryptoJS;
    const payload = {
      id: 123456,
      name: '星海探险队之远方的灯塔',
      author: ['示例作者'],
      tags: ['科幻', '冒险', '短篇'],
      actors: ['林夏', '小白'],
      works: ['星海探险队'],
      likes: '120',
      total_views: '3260',
      comment_total: '26',
    };
    const data = c.AES.encrypt(
      JSON.stringify(payload),
      c.enc.Utf8.parse(c.MD5(ts + '185Hcomic3PAPP7R').toString()),
      { mode: c.mode.ECB },
    ).toString();
    request.onload({ status: 200, responseText: JSON.stringify({ code: 200, data }) });
  });
  await page.waitForFunction(() => ui.getElementById('jm-popup').dataset.state === 'done');
  await page.screenshot({
    path: 'output/playwright/popup.png',
    clip: { x: 0, y: 0, width: 372, height: 458 },
  });
  await page.evaluate(() => {
    const popup = ui.getElementById('jm-popup');
    const links = popup.querySelectorAll('a.jm-tag-item');
    if (
      links.length !== 4 ||
      ![...links].every((a) => a.href.startsWith('https://library.example/jm/search/photos?')) ||
      !ui.getElementById('jm-title-text').href.endsWith('/jm/album/123456') ||
      popup.querySelectorAll('.jm-tags-container span.jm-tag-item').length !== 3
    )
      throw Error('Only authors and tags should become search links on the configured site');
    if (
      popup.textContent.includes('\u00b7') ||
      ![...popup.querySelectorAll('.jm-stats > span')].every(
        (entry, i) => entry.textContent === ['浏览: 3260', '喜欢: 120', '评论: 26'][i],
      )
    )
      throw Error('Statistics must preserve their counts without middle dots');
  });
  const search = (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Search</title>' });
  const context = page.context();
  await page.evaluate(() => (document.body.style.minHeight = '1800px'));
  const pageTop = await page.evaluate(
    () => ui.getElementById('jm-popup').getBoundingClientRect().top + scrollY,
  );
  await page.mouse.move(640, 100);
  await page.mouse.wheel(0, 530);
  await page.waitForFunction(
    (pageTop) => {
      const popup = ui.getElementById('jm-popup');
      const rect = popup.getBoundingClientRect();
      return (
        scrollY > 100 &&
        !popup.hidden &&
        rect.height > 0 &&
        rect.bottom < 0 &&
        Math.abs(rect.top + scrollY - pageTop) <= 1
      );
    },
    pageTop,
    { timeout: 2000 },
  );
  result.push('native wheel scroll moves the popup out of view with its selection');
  await page.mouse.wheel(0, -530);
  await page.waitForFunction(
    (pageTop) => {
      const popup = ui.getElementById('jm-popup');
      return (
        scrollY === 0 &&
        Math.abs(popup.getBoundingClientRect().top - pageTop) <= 1 &&
        popup.dataset.state === 'done' &&
        ui.getElementById('jm-number').textContent === '123456'
      );
    },
    pageTop,
    { timeout: 2000 },
  );
  result.push('scrolling back restores the same result at the original position');
  await context.route('https://library.example/**', search);
  try {
    for (const [field, term] of [
      ['2', '示例作者'],
      ['3', '科幻'],
    ]) {
      const center = await point(`a.jm-tag-item[href*="main_tag=${field}"]`);
      const [tab] = await Promise.all([
        context.waitForEvent('page', { timeout: 3500 }),
        page.mouse.click(...center),
      ]);
      try {
        await tab.waitForLoadState('domcontentloaded');
        const valid = await tab.evaluate(
          ({ field, term }) => {
            const url = new URL(location.href);
            return (
              url.pathname === '/jm/search/photos' &&
              url.searchParams.get('main_tag') === field &&
              url.searchParams.get('search_query') === term &&
              !window.opener &&
              !document.referrer
            );
          },
          { field, term },
        );
        if (!valid) throw Error('Unexpected search destination or referrer');
        result.push('native click opens isolated search tab for ' + term);
      } finally {
        await tab.close();
      }
    }
  } finally {
    await context.unroute('https://library.example/**', search);
  }
  await page.mouse.move(0, 0);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.body.style = 'color:white;background:#101722';
  });
  await page.waitForFunction(
    () => ui.getElementById('jm-popup').getBoundingClientRect().top > 8,
    null,
    { timeout: 2000 },
  );
  await page.screenshot({
    path: 'output/playwright/dark.png',
    clip: { x: 0, y: 0, width: 372, height: 458 },
  });
  await page.evaluate(() => {
    const list = document.createElement('div');
    list.id = 'scroll-feed';
    list.style.cssText = 'height:600px;overflow:auto';
    const more = document.createElement('div');
    more.style.height = '1600px';
    const sample = document.getElementById('first');
    document.body.prepend(list);
    list.append(sample, more);
    getSelection().selectAllChildren(sample);
    sample.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  const gap = () =>
    page.waitForFunction(
      () => {
        const popup = ui.getElementById('jm-popup');
        const rect = popup.getBoundingClientRect();
        const source = getSelection().getRangeAt(0).getBoundingClientRect();
        return !popup.hidden && Math.abs(rect.top - source.bottom - 10) < 1;
      },
      null,
      { timeout: 2000 },
    );
  await gap();
  await page.evaluate(() => (document.getElementById('scroll-feed').scrollTop = 560));
  await gap();
  await page.evaluate(() => {
    if (ui.getElementById('jm-popup').getBoundingClientRect().bottom >= 0 || scrollY !== 0)
      throw Error('The popup must move with the inner scroll area');
    document.getElementById('scroll-feed').scrollTop = 0;
  });
  await gap();
  result.push('scrolling a nested feed out and back preserves the text-to-popup offset');
  await page.evaluate(() => document.getElementById('scroll-feed').remove());
  await page.setViewportSize({ width: 320, height: 460 });
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    const popup = ui.getElementById('jm-popup');
    if (popup.hidden || popup.getBoundingClientRect().left < 40)
      throw Error('Recycling a feed item lost the last usable horizontal anchor');
  });
  result.push('virtualized feed item removal preserves the last anchor');
  await page.evaluate(() => {
    ui.getElementById('jm-title-text').textContent = 'long'.repeat(300);
    window.denyClipboard = true;
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    ui.getElementById('jm-copy').click();
  });
  await page.waitForFunction(() => ui.getElementById('jm-copy').title === '复制失败', null, {
    timeout: 2000,
  });
  await page.waitForFunction(
    () => {
      const popup = ui.getElementById('jm-popup');
      const rect = popup.getBoundingClientRect();
      return (
        rect.right <= innerWidth &&
        rect.bottom <= innerHeight &&
        popup.scrollWidth <= popup.clientWidth
      );
    },
    null,
    { timeout: 2000 },
  );
  await page.keyboard.press('Escape');
  await page.emulateMedia({ colorScheme: 'light' });
  if (errors.length) throw Error(errors.join(', '));
  result.push(
    'keyboard access to close button',
    'Escape closes modal',
    'keyboard selection',
    'clipboard denial',
    'long title after resize',
  );
  return result;
}
